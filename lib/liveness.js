/**
 * 存活探测：定时调一个「便宜且需要鉴权」的接口，判断飞书这条线还通不通。
 *
 * 为什么需要：长连接断了以后，插件这边是**安静**的——没人报错，只是再也收不到事件。
 * 之前只能靠「发条消息试试」，现在每隔几分钟主动探一次，把结果摆在配置页上。
 *
 * 探测本身不依赖长连接（走 HTTPS），所以「探活正常但很久没收到消息」和
 * 「探活失败」能区分开：前者可能是没人发消息，后者才是链路问题。
 *
 * @module dsh-feishu-notify/liveness
 */

/** 默认每 3 分钟探一次。 */
export const DEFAULT_INTERVAL_MS = 3 * 60_000

/**
 * 建一个存活探针。
 * @param options - probe（返回 Promise 的函数）/ intervalMs / now。
 * @returns `{ runOnce, start, stop, snapshot }`。
 */
export function createLiveness({ probe, intervalMs = DEFAULT_INTERVAL_MS, now = () => Date.now() } = {}) {
  let state = {
    runs: 0,
    failures: 0,
    lastProbeAt: 0,
    lastOkAt: 0,
    latencyMs: 0,
    error: '',
  }
  let timer

  /** 探一次，永远不抛（失败记进状态）。 */
  async function runOnce() {
    if (typeof probe !== 'function') return { ...state }
    const startedAt = now()
    try {
      await probe()
      state = { ...state, runs: state.runs + 1, lastProbeAt: now(), lastOkAt: now(), latencyMs: Math.max(0, now() - startedAt), error: '' }
    } catch (error) {
      state = {
        ...state,
        runs: state.runs + 1,
        failures: state.failures + 1,
        lastProbeAt: now(),
        latencyMs: Math.max(0, now() - startedAt),
        error: String(error?.message ?? error ?? '未知错误'),
      }
    }
    return { ...state }
  }

  return {
    runOnce,
    /** 开始定时探测（立刻先探一次）。 */
    start() {
      if (timer !== undefined) return
      void runOnce()
      timer = setInterval(() => { void runOnce() }, Math.max(10_000, intervalMs))
      if (typeof timer.unref === 'function') timer.unref()
    },
    /** 停掉定时器（卸载时）。 */
    stop() {
      if (timer === undefined) return
      clearInterval(timer)
      timer = undefined
    },
    /** 当前状态快照。 */
    snapshot() {
      return { ...state }
    },
  }
}

/**
 * 把探针状态说成一句人话，供配置页显示。
 * @param snapshot - `createLiveness().snapshot()`。
 * @param nowMs - 当前时间。
 * @returns `{ level, text }`，level 为 ok / warn / fail / idle。
 */
export function describeLiveness(snapshot, nowMs = Date.now()) {
  if (snapshot === undefined || snapshot.runs === 0) return { level: 'idle', text: '还没探活过' }
  if (snapshot.error !== '') return { level: 'fail', text: `探活失败：${snapshot.error}` }
  const ago = Math.max(0, Math.round((nowMs - snapshot.lastProbeAt) / 1000))
  const when = ago < 60 ? `${ago} 秒前` : `${Math.round(ago / 60)} 分钟前`
  return { level: 'ok', text: `探活正常（${when}，延迟 ${snapshot.latencyMs}ms）` }
}

/** 多久没收到会话事件就算可疑（有会话在跑的前提下）。 */
export const OUTBOUND_STALE_MS = 10 * 60_000

/**
 * 出站活性：插件还在从宿主收到会话事件吗？
 *
 * 为什么需要它：探活只能证明「我连得上飞书」，证明不了「宿主还在给我事件」。
 * 如果 DSH 升级后事件订阅方式变了，插件会安静地再也不发通知 —— 而探活依然 🟢，
 * 页面看不出任何异常，用户只会以为「最近真的没活儿」。这个字段就是那道分界线。
 *
 * @param options - lastEventAt（最近一次收到会话事件的毫秒时间）/ runningSessions（正在跑的会话数）。
 * @param nowMs - 当前时间。
 * @returns `{ level, text }`，level 为 ok / warn / idle。
 */
export function describeOutboundEvents({ lastEventAt = 0, runningSessions = 0 } = {}, nowMs = Date.now()) {
  const running = Number.isFinite(runningSessions) && runningSessions > 0
  if (!lastEventAt) {
    return running
      ? { level: 'warn', text: '有会话在跑，但一次会话事件都没收到 —— 宿主事件可能没接上' }
      : { level: 'idle', text: '还没收到过会话事件（有任务跑起来这里会变）' }
  }
  const ago = Math.max(0, nowMs - lastEventAt)
  const when = ago < 60_000 ? `${Math.max(1, Math.round(ago / 1000))} 秒前` : `${Math.round(ago / 60_000)} 分钟前`
  if (running && ago >= OUTBOUND_STALE_MS) {
    const minutes = Math.round(ago / 60_000)
    return { level: 'warn', text: `有会话在跑，但已经 ${minutes} 分钟没收到宿主事件 —— 插件可能已经收不到事件了` }
  }
  return { level: 'ok', text: `上次收到会话事件：${when}` }
}