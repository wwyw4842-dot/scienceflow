<?php

namespace App\Http\Controllers;

use App\Models\Anchor;
use App\Models\Artifact;
use App\Models\Card;
use App\Models\Node;
use App\Models\Run;
use App\Models\Utterance;
use App\Services\CheckService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

/**
 * Bot 问答控制器 —— 把前端聊天里脚本答不上的问题转发给 DeepSeek。
 *
 * 角色设定直接复用仓库里现成的角色卡（frontend/src/bots/{bot}/soul.md 与 workflow.md），
 * 拼成系统提示词，让模型"带着这个角色"回答。
 *
 * 密钥红线：DEEPSEEK_API_KEY 只从本机 .env 读取，任何接口都不会把它返回给前端。
 */
class BotAskController extends Controller
{
    /** 允许提问的 Bot，与前端 BOT_IDS 保持一致 */
    private const BOTS = ['main', 'write', 'stat', 'check', 'gate'];

    /** 角色名与一句话职责，用于系统提示词的开场 */
    private const PERSONA = [
        'main'  => ['总管', '听你说怎么写，派活，告诉你结果'],
        'write' => ['写作 Bot', '照甲的原话写正文'],
        'stat'  => ['统计 Bot', '跑回归和检验，再算一遍核对'],
        'check' => ['检查 Bot', '查三条红线，看有没有偏离原话'],
        'gate'  => ['把关 Bot', '把要决定的事摆齐，送给张老师'],
    ];

    /** 硬性规矩，模型不许越线 */
    private const NEVER = [
        'main'  => '不替人拍板；不改写或删掉成员原话；不把一个人私下问的话告诉别人。',
        'write' => '不自己编数字；不覆盖旧稿；不把甲私下说的话告诉别人。',
        'stat'  => '不上传数据；不擅自换变量或样本；不把乙私下说的话告诉别人。',
        'check' => '不替人改正文；不放过没过线的红线；不评价观点对错。',
        'gate'  => '不替张老师选版本；不说哪一版更好；不把张老师私下说的话告诉别人。',
    ];

    /** 项目角色背景，供模型理解"张老师/甲/乙"是谁 */
    private const CAST = '这是一个科研写作小组：张老师（导师，角色代号 pi）拍板定方向；甲（角色代号 jia）负责理论写作；乙（角色代号 yi）负责数据和统计。小组里有五个 Bot 帮忙干活。';

    public function ask(Request $request)
    {
        $data = $request->validate([
            'bot'  => ['required', 'string'],
            'text' => ['required', 'string', 'min:1', 'max:2000'],
        ]);

        if (!in_array($data['bot'], self::BOTS, true)) {
            return response()->json([
                'success' => false,
                'code'    => 'BAD_BOT',
                'message' => '未知的 Bot',
            ], 422);
        }

        $key = (string) config('services.deepseek.key', '');
        if ($key === '') {
            return response()->json([
                'success' => false,
                'code'    => 'NO_KEY',
                'message' => '本机 .env 未配置 DEEPSEEK_API_KEY',
            ], 200);
        }

        $role = (string) $request->query('as', (string) $request->header('X-User-Role', 'pi'));
        $system = $this->systemPrompt($data['bot'], $role);

        try {
            $http = Http::timeout(40)->withHeaders(['Authorization' => 'Bearer ' . $key]);
            // 自建/内网中转站常为自签名证书；仅当 .env 显式关掉校验时才跳过（默认仍严格校验）
            if (!config('services.deepseek.verify', true)) {
                $http = $http->withoutVerifying();
            }
            $resp = $http->post(rtrim((string) config('services.deepseek.url', 'https://api.deepseek.com'), '/') . '/chat/completions', [
                    'model'       => (string) config('services.deepseek.model', 'deepseek-chat'),
                    'messages'    => [
                        ['role' => 'system', 'content' => $system],
                        ['role' => 'user', 'content' => mb_substr($data['text'], 0, 2000)],
                    ],
                    'max_tokens'  => 500,
                    'temperature' => 1.0,
                    'stream'      => false,
                ]);
        } catch (\Throwable $e) {
            return response()->json([
                'success' => false,
                'code'    => 'UPSTREAM',
                'message' => '连不上 DeepSeek 服务',
            ], 200);
        }

        $content = $resp->json('choices.0.message.content');
        if (!$resp->successful() || !is_string($content) || trim($content) === '') {
            return response()->json([
                'success' => false,
                'code'    => 'UPSTREAM',
                'message' => 'DeepSeek 返回异常（HTTP ' . $resp->status() . '）',
            ], 200);
        }

        return response()->json([
            'success' => true,
            'data'    => ['reply' => trim($content), 'bot' => $data['bot']],
        ]);
    }

    /** 角色卡（soul.md / workflow.md）+ 职责 + 红线，拼成系统提示词 */
    private function systemPrompt(string $bot, string $role): string
    {
        [$name, $job] = self::PERSONA[$bot];
        $dir = base_path('frontend/src/bots/' . $bot);
        $cards = '';
        foreach (['soul.md', 'workflow.md'] as $f) {
            $path = $dir . '/' . $f;
            if (is_file($path)) {
                // 角色卡是项目自带的短文本，截断以防提示词过长
                $cards .= "\n---\n" . mb_substr(trim(file_get_contents($path)), 0, 4000) . "\n";
            }
        }
        $viewer = ['pi' => '张老师（导师）', 'jia' => '甲（写作者）', 'yi' => '乙（数据）'][$role] ?? '小组成员';
        return "你是科研协作系统 ScienceFlow 里的「{$name}」，职责：{$job}。此刻正在和{$viewer}对话。\n"
            . self::CAST . "\n"
            . "你的角色设定与工作流如下，说话风格、立场、边界都按这个来：{$cards}\n"
            . "硬性规矩：{$this->neverFor($bot)}\n"
            . "回答要求：用简体中文，口语化、简短（一般三四句话以内），符合上面角色的语气。"
            . "你不知道系统里的实时数据（进度、稿件、检验结果由程序另行展示），涉及具体数字和进度时如实说这部分要看界面，不要编造。";
    }

    private function neverFor(string $bot): string
    {
        return self::NEVER[$bot] ?? '不编造事实。';
    }

    // ==================== 真 Agent：带工具的多轮循环 ====================

    /** 只读工具清单：Agent 能查数据库、能真跑红线检查，但没有改正文的权力 */
    private function toolDefs(): array
    {
        $obj = (object) [];
        return [
            [
                'name' => 'list_drafts',
                'description' => '列出系统里所有草稿版本（版本号、分支、所属节点、字数），用于确定要检查哪一稿。',
                'parameters' => ['type' => 'object', 'properties' => $obj],
            ],
            [
                'name' => 'get_draft_text',
                'description' => '按草稿 ID 读取草稿正文全文，用于核对具体句子。',
                'parameters' => [
                    'type' => 'object',
                    'properties' => ['draft_id' => ['type' => 'string', 'description' => '草稿 ID（来自 list_drafts）']],
                    'required' => ['draft_id'],
                ],
            ],
            [
                'name' => 'check_draft',
                'description' => '对一篇草稿真跑四条红线检查（数字出处、强论断检验、单位读法、原话遵从），返回逐项通过/不通过与具体违规句。这是检查的核心工具。',
                'parameters' => [
                    'type' => 'object',
                    'properties' => ['draft_id' => ['type' => 'string', 'description' => '草稿 ID（来自 list_drafts）']],
                    'required' => ['draft_id'],
                ],
            ],
            [
                'name' => 'list_artifacts',
                'description' => '列出统计产物表（t2 回归结果 / t3 检验结果）的关键数字，用于向成员解释某个数字的出处。',
                'parameters' => ['type' => 'object', 'properties' => $obj],
            ],
            [
                'name' => 'list_utterances',
                'description' => '列出成员已确认的原话及其槽位（如结论强度要求），用于对照正文有没有偏离原话。',
                'parameters' => ['type' => 'object', 'properties' => $obj],
            ],
            [
                'name' => 'list_nodes',
                'description' => '列出研究流程的全部节点（标题、分区、负责人、评审人、阶段），用于回答进度和分工类问题。',
                'parameters' => ['type' => 'object', 'properties' => $obj],
            ],
            [
                'name' => 'list_cards',
                'description' => '列出流转中的卡片/待办（类型、发起人、接收人、状态、内容摘要），用于回答"谁欠谁什么、有什么待决定"。',
                'parameters' => ['type' => 'object', 'properties' => $obj],
            ],
            [
                'name' => 'list_anchors',
                'description' => '列出已确认的锚点（研究问题、样本口径等基线设定），用于核对正文有没有偏离锚点。',
                'parameters' => ['type' => 'object', 'properties' => $obj],
            ],
            [
                'name' => 'list_runs',
                'description' => '列出统计运行记录（所属节点、配方名、状态、起止时间），用于回答跑过什么、跑到哪一步。',
                'parameters' => ['type' => 'object', 'properties' => $obj],
            ],
        ];
    }

    /** 每个 Bot 只拿到自己职责范围内的工具（全部只读） */
    private function toolsFor(string $bot): array
    {
        $allow = [
            'main'  => ['list_nodes', 'list_cards', 'list_drafts', 'list_runs', 'list_utterances'],
            'write' => ['list_drafts', 'get_draft_text', 'list_utterances', 'list_artifacts', 'list_anchors'],
            'stat'  => ['list_runs', 'list_artifacts', 'list_drafts', 'list_nodes'],
            'check' => ['list_drafts', 'get_draft_text', 'check_draft', 'list_artifacts', 'list_utterances'],
            'gate'  => ['list_nodes', 'list_cards', 'list_drafts', 'check_draft', 'list_anchors'],
        ][$bot] ?? [];
        return array_values(array_filter($this->toolDefs(), fn ($t) => in_array($t['name'], $allow, true)));
    }

    /**
     * Agent 问答：模型自己决定调哪个工具、调几次，拿到真实数据后再回答。
     * 最多 5 轮工具调用兜底，工具全部只读。
     */
    public function agent(Request $request)
    {
        $data = $request->validate([
            'bot'  => ['required', 'string'],
            'text' => ['required', 'string', 'min:1', 'max:2000'],
        ]);

        if (!in_array($data['bot'], self::BOTS, true)) {
            return response()->json(['success' => false, 'code' => 'BAD_BOT', 'message' => '未知的 Bot'], 422);
        }

        $key = (string) config('services.deepseek.key', '');
        if ($key === '') {
            return response()->json(['success' => false, 'code' => 'NO_KEY', 'message' => '本机 .env 未配置 DEEPSEEK_API_KEY'], 200);
        }

        $role = (string) $request->query('as', 'pi');
        $messages = [
            ['role' => 'system', 'content' => $this->agentPrompt($data['bot'], $role)],
            ['role' => 'user', 'content' => mb_substr($data['text'], 0, 2000)],
        ];

        $checker = new CheckService();
        $toolLog = [];
        $tools = $this->toolsFor($data['bot']);
        if (count($tools) === 0) {
            return $this->ask($request); // 没有可查数据的 Bot 退回纯角色问答
        }

        for ($round = 0; $round < 5; $round++) {
            $resp = $this->chatRaw($key, $messages, $tools);
            if ($resp === null) {
                return response()->json(['success' => false, 'code' => 'UPSTREAM', 'message' => '连不上模型服务'], 200);
            }

            $msg = $resp['choices'][0]['message'] ?? [];
            $toolCalls = $msg['tool_calls'] ?? null;

            // 没有工具调用 → 这就是最终回答
            if (!is_array($toolCalls) || count($toolCalls) === 0) {
                $content = is_string($msg['content'] ?? null) ? trim($msg['content']) : '';
                if ($content === '') {
                    return response()->json(['success' => false, 'code' => 'UPSTREAM', 'message' => '模型返回空'], 200);
                }
                return response()->json([
                    'success' => true,
                    'data'    => ['reply' => $content, 'bot' => $data['bot'], 'tools' => $toolLog],
                ]);
            }

            // 有工具调用 → 把 assistant 消息原样入栈（保留 tool_calls），再逐个执行只读工具
            $messages[] = ['role' => 'assistant', 'content' => $msg['content'] ?? null, 'tool_calls' => $toolCalls];
            foreach ($toolCalls as $tc) {
                $fn   = (string) ($tc['function']['name'] ?? '');
                $args = json_decode((string) ($tc['function']['arguments'] ?? '{}'), true) ?: [];
                $out  = $this->runTool($fn, $args, $checker);
                $toolLog[] = $fn;
                $messages[] = [
                    'role'         => 'tool',
                    'tool_call_id' => (string) ($tc['id'] ?? ''),
                    'content'      => $out,
                ];
            }
        }

        // 轮数用完仍在调工具 → 收敛为一次不带工具的总结请求
        $resp = $this->chatRaw($key, $messages, null);
        $content = is_string($resp['choices'][0]['message']['content'] ?? null) ? trim($resp['choices'][0]['message']['content']) : '';
        if ($content === '') {
            return response()->json(['success' => false, 'code' => 'UPSTREAM', 'message' => '工具轮数用尽且无法收敛'], 200);
        }
        return response()->json([
            'success' => true,
            'data'    => ['reply' => $content, 'bot' => $data['bot'], 'tools' => $toolLog],
        ]);
    }

    /** 发一次 chat/completions；失败返回 null */
    private function chatRaw(string $key, array $messages, ?array $tools): ?array
    {
        $body = [
            'model'       => (string) config('services.deepseek.model', 'deepseek-chat'),
            'messages'    => $messages,
            'max_tokens'  => 900,
            'temperature' => 0.7,
            'stream'      => false,
        ];
        if ($tools !== null) {
            $body['tools'] = array_map(fn ($t) => ['type' => 'function', 'function' => $t], $tools);
        }
        try {
            $http = Http::timeout(60)->withHeaders(['Authorization' => 'Bearer ' . $key]);
            if (!config('services.deepseek.verify', true)) {
                $http = $http->withoutVerifying();
            }
            $resp = $http->post(rtrim((string) config('services.deepseek.url', 'https://api.deepseek.com'), '/') . '/chat/completions', $body);
            if (!$resp->successful()) {
                return null;
            }
            $json = $resp->json();
            return is_array($json) && isset($json['choices']) ? $json : null;
        } catch (\Throwable $e) {
            return null;
        }
    }

    /** 执行一个只读工具，返回给模型的 JSON 文本 */
    private function runTool(string $fn, array $args, CheckService $checker): string
    {
        try {
            switch ($fn) {
                case 'list_drafts':
                    return json_encode($checker->listDrafts(), JSON_UNESCAPED_UNICODE);
                case 'get_draft_text':
                    $id = (string) ($args['draft_id'] ?? '');
                    $text = $id === '' ? null : $checker->draftText($id);
                    return json_encode($text === null ? ['error' => '找不到该草稿，请先 list_drafts'] : ['text' => $text], JSON_UNESCAPED_UNICODE);
                case 'check_draft':
                    $id = (string) ($args['draft_id'] ?? '');
                    $res = $id === '' ? null : $checker->checkDraft($id);
                    return json_encode($res === null ? ['error' => '找不到该草稿，请先 list_drafts'] : $res, JSON_UNESCAPED_UNICODE);
                case 'list_artifacts':
                    return json_encode(
                        Artifact::with('run:id,flow_name')->get()->map(fn ($a) => [
                            'artifact_type' => $a->artifact_type,
                            'flow' => $a->run?->flow_name,
                            'data' => $a->data_json,
                        ])->all(),
                        JSON_UNESCAPED_UNICODE
                    );
                case 'list_utterances':
                    return json_encode(
                        Utterance::with('slots')->where('confirmed', true)->get()->map(fn ($u) => [
                            'by_role' => $u->by_role,
                            'text' => $u->text,
                            'slots' => $u->slots->map(fn ($s) => ['type' => $s->slot_type, 'value' => $s->value])->all(),
                        ])->all(),
                        JSON_UNESCAPED_UNICODE
                    );
                case 'list_nodes':
                    return json_encode(
                        Node::orderBy('x')->get()->map(fn ($n) => [
                            'title' => $n->title, 'zone' => $n->zone, 'owner' => $n->owner,
                            'reviewer' => $n->reviewer, 'phase' => $n->phase,
                        ])->all(),
                        JSON_UNESCAPED_UNICODE
                    );
                case 'list_cards':
                    return json_encode(
                        Card::orderBy('created_at', 'desc')->limit(20)->get()->map(fn ($c) => [
                            'title' => $c->title, 'type' => $c->card_type, 'from' => $c->from_role,
                            'to' => $c->to_role, 'status' => $c->status, 'body' => Str::limit((string) $c->body, 120),
                        ])->all(),
                        JSON_UNESCAPED_UNICODE
                    );
                case 'list_anchors':
                    return json_encode(
                        Anchor::whereNotNull('confirmed_at')->get()->map(fn ($a) => [
                            'label' => $a->label, 'value' => $a->value,
                        ])->all(),
                        JSON_UNESCAPED_UNICODE
                    );
                case 'list_runs':
                    return json_encode(
                        Run::with('node:id,title')->orderBy('started_at')->get()->map(fn ($r) => [
                            'flow' => $r->flow_name, 'status' => $r->status,
                            'node' => $r->node?->title, 'started' => (string) $r->started_at,
                        ])->all(),
                        JSON_UNESCAPED_UNICODE
                    );
                default:
                    return json_encode(['error' => '未知工具: ' . $fn], JSON_UNESCAPED_UNICODE);
            }
        } catch (\Throwable $e) {
            return json_encode(['error' => '工具执行失败'], JSON_UNESCAPED_UNICODE);
        }
    }

    /** Agent 版系统提示词：角色卡 + 告知它有哪些工具、必须真查再答 */
    private function agentPrompt(string $bot, string $role): string
    {
        [$name, $job] = self::PERSONA[$bot];
        $dir = base_path('frontend/src/bots/' . $bot);
        $cards = '';
        foreach (['soul.md', 'workflow.md'] as $f) {
            $path = $dir . '/' . $f;
            if (is_file($path)) {
                $cards .= "\n---\n" . mb_substr(trim(file_get_contents($path)), 0, 4000) . "\n";
            }
        }
        $viewer = ['pi' => '张老师（导师）', 'jia' => '甲（写作者）', 'yi' => '乙（数据）'][$role] ?? '小组成员';
        return "你是科研协作系统 ScienceFlow 里的「{$name}」，职责：{$job}。此刻正在和{$viewer}对话。\n"
            . self::CAST . "\n"
            . "你的角色设定与工作流如下，说话风格、立场、边界都按这个来：{$cards}\n"
            . "硬性规矩：{$this->neverFor($bot)}\n"
            . "你现在接的是真实系统数据库，有工具可用：查草稿列表、读草稿正文、对草稿真跑红线检查、查统计产物、查已确认原话。\n"
            . "工作方式：成员问到具体稿件、红线、数字、进度时，必须先调用工具拿真实数据，再根据工具返回作答；严禁凭猜测编造数字或检查结果。闲聊和角色性问题可直接回答。\n"
            . "回答要求：简体中文，口语化，先给结论再给依据，引用检查结果时说明是哪条红线、哪个数字、哪一句。不要贴原始 JSON。";
    }
}
