// Snarky / Deadpan Catgirl (吐槽系猫娘) dialogue bank with anti-repeat cooldown & telemetry reactions

const COOLDOWN_MS = 120_000; // Same line won't repeat within 2 minutes

export const LINES = {
  greet: [
    '又开工了？先说好，这次写崩了不许甩锅给猫。',
    '上线打卡。右下角风水挺好，我先蹲这看着你。',
    '来了来了，别催，猫娘开机也是要伸个懒腰的。',
    '新会话启动～希望今天不要又出现神奇的玄学 Bug。',
  ],
  thinking: [
    '别吵，CPU 正在冒烟，让我帮你过过脑子……',
    '头顶发卡开始转圈了，稍等一下下。',
    '嗯……这需求看着有点东西，我先琢磨琢磨怎么不翻车。',
    '正在深度思考中，趁现在快去喝口水吧。',
    '让我算算这一步要烧掉多少 Token……算了不看了。',
  ],
  tool_command: [
    '敲终端呢，祈祷这次别弹一屏红字吧。',
    '命令丢进去了，要是报错我可第一个笑你。',
    '正在跑脚本……我先捂半只耳朵防爆炸。',
  ],
  tool_edit: [
    '哒哒哒改代码中，顺手帮你把坑填平。',
    '正在给代码动手术，千万别手滑断电啊。',
    '写文件呢，别盯着我看，看我我也不会写得更快。',
  ],
  tool_read: [
    '翻仓库资料中，这代码藏得比猫粮还深。',
    '正在翻案底查上下文，马上搞清楚。',
    '扫文件中……还好我异瞳视力不错。',
  ],
  tool_browser: [
    '打开浏览器去现场看看，希望别又撞上奇葩弹窗。',
    '正在网上巡逻查资料，别乱动我鼠标啊。',
  ],
  tool_subagent: [
    '摇了个小弟去后台干活，我继续在这监工喵。',
    '派分身出去跑腿了，这叫合理摸鱼。',
  ],
  tool_image: [
    '开始画图了，这次抽卡可别给我画出六根手指。',
    '调色中～要是出神图记得给我加小鱼干。',
  ],
  tool_generic: [
    '工具转起来了，稳着点稳着点。',
    '正在调工具干活，别急嘛。',
  ],
  error: [
    '啧，红了。我就知道没这么顺利。',
    '炸毛了！刚才那步翻车了，快看一眼日志！',
    '好家伙，这报错栈比我尾巴还长……我先擦把汗。',
    '完蛋，踩雷了。行吧，深呼吸，咱们再修一次。',
  ],
  done: [
    '搞定收工！快夸我两句，不然等会儿我就缩边上装睡。',
    '跑完了跑完了，验收一下吧，应该没留坑。',
    '完工～记得顺手摸摸头当报酬啊。',
    '交差！这波发挥还算稳，给猫记一功。',
  ],
  long_task_done: [
    '喂！跑了 {sec} 秒的大活儿终于完工啦，别切屏摸鱼了快回来看！',
    '叮咚～足足肝了 {sec} 秒，本猫替你盯完了，速来验收！',
  ],
  cancel: [
    '欸？半路叫停？行吧，那我原地切换摸鱼模式。',
    '撤回了啊……正好，我爪子都酸了。',
  ],
  poke: [
    '干嘛戳我，我又不是发送按钮。',
    '再戳一下扣你五分钟专注度喵。',
    '在呢在呢，角落视野挺好，你忙你的。',
    '喂，戳 Q 弹了很有成就感是吧？',
    '别戳了，呆毛都被你晃晕了。',
    '有空戳猫，不如看看刚才那段逻辑有没有边界条件？',
  ],
  pat_start: [
    '唔……手法还行，勉强给你摸两秒。',
    '别把呆毛揉塌了喂……（耳朵偷偷压平）',
    '哼，拿摸头抵加班费是吧？这次先收下了。',
  ],
  pat_shy: [
    '行了行了！再撸下去猫都要变成一滩泥了！',
    '够了够了，摸满三秒自动弹开，这是原则！',
    '唔哇别搓了，发卡要歪了啦！',
  ],
  drag_start: [
    '喂！拎猫后颈犯规啊！',
    '放我下来！我晕鼠标指针！',
    '换角落摆摊吗？别把我甩到任务栏外面就行。',
  ],
  drag_drop: [
    '落地平安……下次轻点放啊喂。',
    '行吧，这边光线看着也凑合。',
  ],
  tuck_edge: [
    '行，那我就贴着红框边暗中观察了。',
    '缩边模式启动，有事鼠标划过来就行。',
  ],
  sleep_enter: [
    '半天没动静，我先眯一会儿，出事再喊我……',
    '你也摸鱼我也睡，很公平吧……呼……',
  ],
  sleep_talk: [
    '唔……不许删库……zZ',
    '……把那只报错的虫子按住……呼……',
    '……小鱼干……Token 别烧太快……zZ',
  ],
  wake: [
    '唔哇！醒了醒了！我没偷懒，只是闭目思考！',
    '呼……泡泡破了。咋了，又有新活儿？',
  ],
  ambient: [
    '右下角风景不错，正好盯着你有没有摸鱼。',
    '这个背景壁纸挺好看的，我就勉为其难当个前景立绘吧。',
    'Token 在烧，你在看，我在发呆。',
    '说起来，今天的代码跑过测试了吗？',
    '耳朵动一下不是在卖萌，是在接收信号。',
    '要是困了就歇会儿，猫都替你累得慌。',
  ],

  // --- Telemetry & Quota-Eating Lines ---
  eat_snack: [
    '啊呜！嚼掉 {cost} 额度小鱼干，塞牙缝刚刚好～',
    '投喂收到！{cost} 额度入口即化，速度 {spd} tok/s。',
    '吧唧吧唧……刚那轮才花了 {cost}，勤俭持家嘛。',
  ],
  eat_meal: [
    '哦豁，投喂 {cost} 额度正餐！本猫先炫为敬！',
    '咕噜吞下 {cost} Token 等价额度，这波干活管饱！',
    '开饭啦～刚吃掉 {cost}，缓存命中 {hit}% 还算体面。',
  ],
  eat_feast: [
    '唔哇！！一口狂吞 {cost} 豪华大餐，猫要吃撑打嗝了……嗝！',
    '好家伙这顿 {cost} 额度满汉全席！主人你钱包还扛得住吗？',
    '饱了饱了真吃不下了……刚那口直接炫掉 {cost}，太奢侈啦！',
  ],
  cache_miss: [
    '炸毛警报！刚 {inp} 新输入缓存 0% 命中，直接烧满价额度了喂！',
    '完蛋，缓存全掉了！{inp} Token 原价现烤，我替你心疼三秒！',
    '喂！刚才缓存断档吃了 {inp} 生肉，赶紧稳住前缀别瞎切系统提示！',
  ],
  cache_hit_high: [
    '漂亮！缓存命中 {hit}%，这一轮白嫖省下 {saved} Token，真香！',
    '省钱小能手上线～缓存狂吃 {hit}%，替你保住 {saved} 额度！',
  ],
  speed_turbo: [
    '涡轮全开！！刚才飙到 {spd} tok/s，我呆毛都被吹弯了！',
    '哇哦 {spd} tok/s！今天机房是给猫娘加了氮气加速吗？',
    '嗖地一下就吐完了（{spd} tok/s），这手感才像话嘛！',
  ],
  stall: [
    '喂……已经转圈 {sec} 秒没动静了，是不是卡终端审批或撞限流了？',
    '猫都快打哈欠了（已等 {sec} 秒），快瞟一眼是不是卡住啦！',
  ],
  context_warn_65: [
    '提醒一嘴：当前上下文已经堆到 {pct}%（{ctx}）了，抽空可以 /compact 瘦个身。',
    '脑容量过 {pct}% 啦～再塞下去猫耳都要冒烟咯，记得看情况 /compact！',
  ],
  context_warn_85: [
    '红色预警！上下文飙到 {pct}%（{ctx}）了，快敲 /compact 倒倒垃圾！',
    '撑爆了撑爆了！上下文 {pct}% 啦，再不 /compact 额度要按吨烧了！',
  ],
  compact_done: [
    '呼——刚 /compact 完脑子轻快多了，连发卡都变轻盈了喵！',
    '上下文瘦身完成！多余废话打包清掉，又能神清气爽继续肝啦～',
  ],
  model_switch_heavy: [
    '哟，换上 {model} 重炮了？行，今天猫粮管饱！',
    '切到 {model} 了啊，这波看来是硬骨头，本猫打起精神盯紧点。',
  ],
  model_switch_light: [
    '切到 {model} 省钱模式啦？小鱼干减半我也忍了。',
    '换轻量模型 {model} 了，主打一个细水长流是吧？',
  ],
  budget_high: [
    '滴滴滴！今日自定额度预算已经吃掉 {pct}% 了，悠着点花呀主人！',
    '猫粮罐头快见底了（已用 {pct}%），再狂飙就要啃空气啦！',
  ],
};

export function formatTokens(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(2)}k`;
  return String(Math.round(num));
}

export function toolCategory(toolName = '') {
  const n = String(toolName).toLowerCase();
  if (/command|terminal|shell|exec|bash|powershell/.test(n)) return 'tool_command';
  if (/write|edit|patch|replace|create|delete/.test(n)) return 'tool_edit';
  if (/read|view|grep|find|list|search|glob/.test(n)) return 'tool_read';
  if (/browser|web|url|fetch/.test(n)) return 'tool_browser';
  if (/subagent|swarm|workflow|agent/.test(n)) return 'tool_subagent';
  if (/image|draw|paint/.test(n)) return 'tool_image';
  return 'tool_generic';
}

export class SpeechBank {
  constructor() {
    this.recent = new Map();
  }

  pick(category, vars = null) {
    const pool = LINES[category];
    if (!pool || pool.length === 0) return null;
    const now = Date.now();
    const fresh = pool.filter((line) => now - (this.recent.get(line) || 0) > COOLDOWN_MS);
    const list = fresh.length > 0 ? fresh : pool;
    const chosen = list[Math.floor(Math.random() * list.length)];
    this.recent.set(chosen, now);
    if (!vars) return chosen;
    return chosen.replace(/\{(\w+)\}/g, (_m, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
  }
}
