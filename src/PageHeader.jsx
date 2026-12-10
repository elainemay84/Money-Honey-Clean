import ResponsiveText from './ResponsiveText'

export default function PageHeader({ backLabel, onBack, children, subtitle = null, action = null, className = '', showBack = true }) {
  return (
    <div className={`page-header ${className}`.trim()}>
      {showBack ? (
        <button type="button" className="page-back" onClick={onBack}>
          ‹ {backLabel}
        </button>
      ) : null}
      {subtitle ? (
        <div className="page-header-title-group">
          <ResponsiveText className="page-header-main-title">{children}</ResponsiveText>
          <small className="page-header-subtitle">{subtitle}</small>
        </div>
      ) : <ResponsiveText className="page-header-main-title">{children}</ResponsiveText>}
      {action ? <div className="page-header-action">{action}</div> : null}
    </div>
  )
}
