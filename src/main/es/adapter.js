/**
 * ClusterAdapter —— 7.x 与 8 系（8.x/9.x）差异面封装（03-架构 §3.1）。
 * M1 阶段两代 API 的读路径基本一致，适配器先立接口并按 major 路由；
 * M2/M3 中已知的差异点（_cat/shards 参数、_cluster/reroute 重试、type 相关路径）
 * 全部走无 type API（7.x 亦兼容），到时在对应方法内分支。
 */
export function createAdapter(major) {
  const adapterId = major >= 8 ? 'v8' : 'v7'
  return {
    id: adapterId,
    major,
    /** M2: shard 分布 —— V8 系用 _cat/shards?format=json，V7 需注意 h= 参数差异 */
    catShardsPath() {
      return adapterId === 'v8' ? '/_cat/shards?format=json' : '/_cat/shards?format=json&h=index,shard,prirep,state,store,node,unassigned_reason'
    },
    /** M2: reroute —— V8 系对 retry_failed 的重试语义更严格 */
    supportsRerouteRetry() {
      return adapterId === 'v8'
    }
  }
}
