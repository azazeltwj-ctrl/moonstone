<script setup>
/** 告警内联归因详情：Root Cause 置顶 + 节点资源条形表（按占用排序）+ 触发时刻速率/写入活跃 */
defineProps({ parsed: { type: Object, default: null } })

/* 指标Severity：≥85 红 / ≥70 黄 / 其余 accent；null 为无样本（灰底零条） */
const sev = (v) => (v == null ? 'rgba(127,127,140,.35)' : v >= 85 ? 'var(--red)' : v >= 70 ? 'var(--yellow)' : 'var(--accent)')
/* 节点按三维最大值降序——资源占用最高的排最前，第一行即"最热的节点" */
const sortedNodes = (parsed) => [...(parsed.nodes || [])]
  .sort((a, b) => Math.max(b.cpu || 0, b.heap || 0, b.disk || 0) - Math.max(a.cpu || 0, a.heap || 0, a.disk || 0))
const maxRate = (ws) => Math.max(...ws.map((w) => w.rate || 0), 1)
</script>

<template>
  <div v-if="parsed" class="fire-detail" @click.stop>
    <!-- Root Cause：为什么触发（最重要的信息置顶） -->
    <div class="fd-cause">
      <svg class="ic"><use href="#i-alert"/></svg>
      <div class="fd-cause-b">
        <div class="fd-cause-t">Root Cause（异常原因分析）</div>
        <ul v-if="(parsed.reasons || []).length" class="fd-cause-rs">
          <li v-for="(rs, i) in parsed.reasons" :key="i">{{ rs }}</li>
        </ul>
        <div v-else class="fd-cause-e">未捕获到明确原因——建议查看「节点」页热点线程与 _cluster/allocation/explain</div>
      </div>
    </div>

    <!-- 双面板：节点资源（条形表） / 触发时刻速率 + 写入活跃 -->
    <div class="fd-cols">
      <div class="fd-panel">
        <div class="fd-ph">节点资源<span class="dim">· 按占用排序</span></div>
        <div v-for="n in sortedNodes(parsed)" :key="n.name" class="fd-nrow">
          <span class="fd-nm mono" :title="n.name">{{ n.name }}</span>
          <div v-for="g in [{ k: 'CPU', v: n.cpu }, { k: 'Heap', v: n.heap }, { k: 'Disk', v: n.disk }]" :key="g.k" class="fd-gauge">
            <span class="fd-gk">{{ g.k }}</span>
            <span class="fd-gbar"><i :style="{ width: (g.v == null ? 0 : Math.min(100, g.v)) + '%', background: sev(g.v) }"></i></span>
            <span class="fd-gv tnum">{{ g.v == null ? '—' : g.v + '%' }}</span>
          </div>
        </div>
        <div v-if="!(parsed.nodes || []).length" class="fd-none">无节点快照</div>
      </div>

      <div class="fd-panel">
        <div class="fd-ph">Rate at Firing（触发时刻速率）</div>
        <div class="fd-kv"><span>Search（搜索）</span><b class="tnum">{{ (parsed.threadPools || {}).qpsSearch ?? '—' }}/s</b></div>
        <div class="fd-kv"><span>Index（写入）</span><b class="tnum">{{ (parsed.threadPools || {}).qpsIndex ?? '—' }}/s</b></div>
        <div class="fd-kv"><span>merge</span><b class="tnum">{{ (parsed.threadPools || {}).mergeTimeS ?? '—' }}s/s</b></div>

        <template v-if="(parsed.topWriters || []).length">
          <div class="fd-ph" style="margin-top:12px">Active Writers（写入活跃索引）<span class="dim">· 相对最大值</span></div>
          <div v-for="w in parsed.topWriters" :key="w.index" class="fd-wrow">
            <span class="nm mono" :title="w.index">{{ w.index }}</span>
            <span class="fd-gbar"><i :style="{ width: Math.min(100, ((w.rate || 0) / maxRate(parsed.topWriters)) * 100) + '%', background: 'var(--accent)' }"></i></span>
            <span class="fd-gv tnum">{{ w.rate }}/s</span>
          </div>
        </template>
      </div>
    </div>

    <!-- 下一跳指引 -->
    <div class="fd-foot">
      <svg class="ic"><use href="#i-chev-r"/></svg>
      Live Tasks（实时任务）：在「节点」页展开详情可查看与取消
    </div>
  </div>
</template>

<style scoped>
/* Root Cause 置顶黄框 */
.fd-cause{display:flex; gap:11px; border:1px solid rgba(224,174,77,.4); background:rgba(224,174,77,.07);
  border-radius:12px; padding:12px 14px; margin-bottom:12px}
.fd-cause > .ic{flex:none; width:14px; height:14px; color:var(--yellow); margin-top:2px}
.fd-cause-t{font-size:12.5px; font-weight:650; color:var(--yellow); margin-bottom:6px}
.fd-cause-rs{margin:0; padding:0; list-style:none; display:flex; flex-direction:column; gap:5px}
.fd-cause-rs li{font-size:12.5px; color:var(--fg2); line-height:1.55}
.fd-cause-rs li::before{content:'●'; color:var(--yellow); font-size:8px; margin-right:8px; vertical-align:2px}
.fd-cause-e{font-size:12px; color:var(--fg3); line-height:1.55}

/* 双面板 */
.fd-cols{display:grid; grid-template-columns:1.2fr 1fr; gap:12px}
.fd-panel{background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:12px 14px; min-width:0}
.fd-ph{font-size:12px; font-weight:650; color:var(--fg2); margin-bottom:8px}
.fd-ph .dim{font-weight:400; color:var(--fg3); font-size:11px; margin-left:6px}
.fd-none{font-size:12px; color:var(--fg3); padding:6px 0}

/* 节点资源条形行：名称 + 三指标（微条 + 数值） */
.fd-nrow{display:flex; align-items:center; gap:12px; padding:7px 0; border-bottom:1px solid var(--border)}
.fd-nrow:last-child{border-bottom:none}
.fd-nm{width:110px; flex:none; font-size:12px; color:var(--fg); overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
.fd-gauge{flex:1; display:flex; align-items:center; gap:6px; min-width:0}
.fd-gk{flex:none; width:36px; font-size:10.5px; color:var(--fg3)}
.fd-gbar{flex:1; height:5px; border-radius:3px; background:rgba(127,127,140,.15); overflow:hidden; min-width:0}
.fd-gbar i{display:block; height:100%; border-radius:3px; transition:width .3s}
.fd-gv{flex:none; width:46px; text-align:right; font-size:11.5px; color:var(--fg2)}

/* 速率键值行 */
.fd-kv{display:flex; justify-content:space-between; align-items:center; gap:10px; padding:6px 0; border-bottom:1px solid var(--border); font-size:12.5px; color:var(--fg3)}
.fd-kv b{color:var(--fg); font-weight:650}

/* 写入活跃行 */
.fd-wrow{display:flex; align-items:center; gap:9px; padding:6px 0; font-size:12px}
.fd-wrow .nm{flex:none; width:38%; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--fg2); font-size:11.5px}
.fd-wrow .fd-gbar{flex:1}
.fd-wrow .fd-gv{width:56px}

/* 底部指引 */
.fd-foot{margin-top:12px; font-size:11.5px; color:var(--fg3); display:flex; align-items:center; gap:7px}
.fd-foot .ic{flex:none; width:12px; height:12px}

@media (max-width: 900px){
  .fd-cols{grid-template-columns:1fr}
}
</style>
