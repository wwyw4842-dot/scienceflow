/**
 * 在线问答桥接（唯一一处允许联网的前端模块）。
 *
 * 背景：本项目的演示脚本（domain/answer.ts）离线运行、不编造数据，
 * 所有进度/红线/系数类回答都来自录制的本地数据。当脚本答不上来（返回 UNKNOWN 兜底句）时，
 * 这里把这句话转给后端 DeepSeek 接口，让 Bot 用角色设定自由回答闲聊类问题。
 *
 * 设计约束：
 * - 走 Vite 开发服务器的相对路径 /api 代理，源码里不出现任何绝对地址。
 * - 后端没起、或未配置 DEEPSEEK_API_KEY 时，静默失败，界面上保持原演示脚本的回答，不留痕。
 * - 真实数据类问题仍由离线脚本负责，本模块只兜底闲聊，不参与数据展示。
 */
export function askRemote(bot: string, role: string, text: string, onReply: (reply: string) => void): void {
  fetch(`/api/v1/bots/ask?as=${encodeURIComponent(role)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bot, text }),
  })
    .then((x) => x.json())
    .then((d) => { if (d && d.success && d.data && typeof d.data.reply === 'string' && d.data.reply.trim()) onReply(d.data.reply.trim()) })
    .catch(() => { /* 后端没起就算了，演示照旧 */ })
}

/**
 * 真 Agent 通道：后端带只读工具循环，会真查数据库、真跑红线检查再回答。
 * 检查 Bot 的每一句都走这里；失败时调用 onFail，由界面上给出诚实提示。
 */
export function askAgent(bot: string, role: string, text: string, onReply: (reply: string) => void, onFail?: () => void): void {
  fetch(`/api/v1/bots/agent?as=${encodeURIComponent(role)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bot, text }),
  })
    .then((x) => x.json())
    .then((d) => {
      if (d && d.success && d.data && typeof d.data.reply === 'string' && d.data.reply.trim()) onReply(d.data.reply.trim())
      else onFail?.()
    })
    .catch(() => { onFail?.() })
}
