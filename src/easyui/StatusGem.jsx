/**
 * easyui StatusGem：集群健康状态宝石。
 * 三色宝石（绿/黄/红）+ 呼吸辉光 + 0/1/2 语义徽标 + 可选「自动创建索引」行。
 * 岛红线：数据 props 进、无业务状态、主题走 CSS 变量。
 *
 * 用法：<StatusGem status="green" sub="全部分片已分配" autoCreate={{ on: true, raw: 'true' }} />
 */
export function StatusGem({ status = 'green', sub = '', autoCreate = null }) {
  const cur = ['green', 'yellow', 'red'].includes(status) ? status : 'green'
  const cn = { green: '正常', yellow: '降级', red: '异常' }[cur]
  return (
    <div className="eu-sgem">
      <div className="eu-sgem-hero">
        <span className={'eu-sgem-gem ' + cur[0]}>
          <span className="eu-sgem-core" />
        </span>
        <div>
          <div className={'eu-sgem-big ' + cur[0]}>{cur.toUpperCase()}</div>
          <div className="eu-sgem-sub">{cn}{sub ? ' · ' + sub : ''}</div>
        </div>
      </div>
      {autoCreate != null && (
        <div className="eu-sgem-auto">
          自动创建索引
          <span className={'eu-sgem-st ' + (autoCreate.on ? 'on' : 'off')}>
            <i />{autoCreate.on ? '已开启' : '已关闭'}
          </span>
          <span className="eu-sgem-key mono" title={'action.auto_create_index = ' + String(autoCreate.raw)}>action.auto_create_index</span>
        </div>
      )}
    </div>
  )
}
