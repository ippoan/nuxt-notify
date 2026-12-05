// アルコール検知メールの受け取り手を宛先画面 (recipients.vue) で扱うためのロジック。
// グループ (notify の recipient group) は画面に出さず、最初にチェックを付けたときに自動で作る。
// 血圧の日報メールの受け取り手 (BP_REPORT_GROUP_NAME) も同じ仕組みで、グループ名と文言だけが違う。

// ippoan/alc-measurements-worker の crates/measurements/src/alert.rs:36 `ALERT_GROUP` と同じ文字列。
// 一字違うと誰にも届かない。
export const ALERT_GROUP_NAME = 'アルコール検知'

// ippoan/alc-measurements-worker の血圧の日報 (毎朝 7:00 のメール) の宛先グループ名。送る側と一字でも違うと誰にも届かない。
export const BP_REPORT_GROUP_NAME = '血圧の日報'

// ippoan/alc-vein-worker の指静脈の日報 (毎朝 7:00 のメール) の宛先グループ名 (`report::REPORT_GROUP`)。一字違うと誰にも届かない。
export const VEIN_REPORT_GROUP_NAME = '指静脈の日報'

export type ApiFetch = <T>(path: string, options?: { method?: string; body?: string }) => Promise<T>

export interface NotifyGroup {
  id: string
  name: string
}

export interface GroupMember {
  id: string
}

/** groups から警告グループを名前で探す。 */
export function findAlertGroup(groups: NotifyGroup[], groupName: string = ALERT_GROUP_NAME): NotifyGroup | null {
  return groups.find((g) => g.name === groupName) ?? null
}

/** 警告グループのメンバー (宛先の id の集合。メンバー API の応答は宛先の行そのもので、キーは id)。グループが無ければ空。 */
export async function loadAlertMembers(apiFetch: ApiFetch, groupName: string = ALERT_GROUP_NAME): Promise<Set<string>> {
  const group = findAlertGroup(await apiFetch<NotifyGroup[]>('/notify/groups'), groupName)
  if (!group) return new Set()
  const members = await apiFetch<GroupMember[]>(`/notify/groups/${group.id}/members`)
  return new Set(members.map((m) => m.id))
}

/**
 * 警告グループの id を返す。無ければ作る。
 * 作成が (一意制約違反などで) どんな失敗をしても、引き直して名前で探す。それでも無ければ失敗を投げる。
 */
export async function ensureAlertGroup(apiFetch: ApiFetch, groupName: string = ALERT_GROUP_NAME): Promise<string> {
  const existing = findAlertGroup(await apiFetch<NotifyGroup[]>('/notify/groups'), groupName)
  if (existing) return existing.id
  try {
    const created = await apiFetch<NotifyGroup>('/notify/groups', {
      method: 'POST',
      body: JSON.stringify({ name: groupName }),
    })
    if (created?.id) return created.id
  } catch {
    // 同時作成などで失敗しても、下で引き直して確かめる
  }
  const refetched = findAlertGroup(await apiFetch<NotifyGroup[]>('/notify/groups'), groupName)
  if (!refetched) throw new Error('通知グループを作れませんでした。もう一度お試しください')
  return refetched.id
}

/** チェックを付ける (グループが無ければ作る)。 */
export async function addAlertMember(
  apiFetch: ApiFetch,
  recipientId: string,
  groupName: string = ALERT_GROUP_NAME,
): Promise<void> {
  const groupId = await ensureAlertGroup(apiFetch, groupName)
  await apiFetch(`/notify/groups/${groupId}/members`, {
    method: 'POST',
    body: JSON.stringify({ recipient_ids: [recipientId] }),
  })
}

/** チェックを外す。グループが無ければ外すものも無い。 */
export async function removeAlertMember(
  apiFetch: ApiFetch,
  recipientId: string,
  groupName: string = ALERT_GROUP_NAME,
): Promise<void> {
  const group = findAlertGroup(await apiFetch<NotifyGroup[]>('/notify/groups'), groupName)
  if (!group) return
  await apiFetch(`/notify/groups/${group.id}/members/${recipientId}`, { method: 'DELETE' })
}

export type AlertTestResult = { ok: true; sent: number; failed: number } | { ok: false; message: string }

const ALERT_TEST_GENERIC_ERROR = 'テスト送信に失敗しました'

/** アルコール検知メールのテストを受け取り手全員に送る。投げない。 */
export async function sendAlertTest(
  apiFetch: ApiFetch,
  path: string = '/measurements/alert-test',
  label: string = 'アルコール検知メール',
): Promise<AlertTestResult> {
  try {
    const res = await apiFetch<{ sent?: number; failed?: number }>(path, { method: 'POST' })
    if (typeof res?.sent !== 'number') return { ok: false, message: ALERT_TEST_GENERIC_ERROR }
    return { ok: true, sent: res.sent, failed: res.failed ?? 0 }
  } catch (e: any) {
    const code = e?.data?.error ?? e?.response?._data?.error
    if (e?.status === 403 || code === 'forbidden') return { ok: false, message: '管理者だけが送れます' }
    if (e?.status === 409 || code === 'no_recipients') {
      return { ok: false, message: `${label}の受け取り手がいません` }
    }
    if (e?.status === 503 || code === 'mail_unavailable') return { ok: false, message: 'メールを送れない状態です' }
    return { ok: false, message: ALERT_TEST_GENERIC_ERROR }
  }
}

/** 血圧の日報メールのテストを受け取り手全員に送る。投げない。 */
export function sendBpReportTest(apiFetch: ApiFetch): Promise<AlertTestResult> {
  return sendAlertTest(apiFetch, '/measurements/bp-report-test', '血圧の日報')
}

/** 指静脈の日報メールのテストを受け取り手全員に送る。投げない。 */
export function sendVeinReportTest(apiFetch: ApiFetch): Promise<AlertTestResult> {
  return sendAlertTest(apiFetch, '/vein/daily-report-test', '指静脈の日報')
}

/** テスト送信の結果を 1 行の文言にする。 */
export function alertTestMessage(result: AlertTestResult): string {
  if (!result.ok) return result.message
  return result.failed > 0
    ? `${result.sent} 件送信しました (失敗 ${result.failed} 件)`
    : `${result.sent} 件送信しました`
}

/** メールの無い宛先はチェックできない。理由 (title) を返す。チェックできるなら空。 */
export function alertCheckDisabledReason(email: string | null): string {
  return email ? '' : 'メールが未登録のため選べません'
}

export interface AlertMemberStore {
  /** 受け取り手を読み直す。 */
  load(): Promise<void>
  /** チェックを付ける / 外す。終わったら読み直す。 */
  toggle(recipientId: string, checked: boolean): Promise<void>
}

export interface AlertMemberStoreOptions {
  /** 受け取り手のグループ名 (既定はアルコール検知)。 */
  groupName?: string
  /** エラー文に出す呼び名 (既定はアルコール検知メール)。 */
  label?: string
}

/** 受け取り手の state を持つ。members が変わるたび onMembers、失敗したら onError を呼ぶ。 */
export function createAlertMemberStore(
  apiFetch: ApiFetch,
  onMembers: (members: Set<string>) => void,
  onError: (message: string) => void,
  options: AlertMemberStoreOptions = {},
): AlertMemberStore {
  const groupName = options.groupName ?? ALERT_GROUP_NAME
  const label = options.label ?? 'アルコール検知メール'
  // 読み込みは重なりうる (開いた直後の読み込み中にチェックを触る等)。最後に始めたものだけを反映し、古い結果で上書きしない。
  let latest = 0
  async function load() {
    const mine = ++latest
    try {
      const members = await loadAlertMembers(apiFetch, groupName)
      if (mine === latest) onMembers(members)
    } catch (e: any) {
      if (mine !== latest) return
      onMembers(new Set())
      onError(`${label}の受け取り手を読み込めませんでした: ` + (e.message || String(e)))
    }
  }
  async function toggle(recipientId: string, checked: boolean) {
    try {
      if (checked) await addAlertMember(apiFetch, recipientId, groupName)
      else await removeAlertMember(apiFetch, recipientId, groupName)
    } catch (e: any) {
      onError(`${label}の設定に失敗しました: ` + (e.message || String(e)))
    }
    await load()
  }
  return { load, toggle }
}
