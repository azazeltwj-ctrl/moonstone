/** easyui Skeleton：shimmer 结构占位（纯 CSS，零依赖） */
export function Skeleton({ lines = 3, height = 12, gap = 9 }) {
  return (
    <div className="eu-skel-w">
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="eu-skel" style={{
          height: height + 'px',
          width: i === lines - 1 ? '40%' : [60, 80, 70, 90, 50][i % 5] + '%',
          marginBottom: i < lines - 1 ? gap + 'px' : 0
        }} />
      ))}
    </div>
  )
}
