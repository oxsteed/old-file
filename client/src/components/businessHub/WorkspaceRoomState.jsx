import SectionLoadError from '../SectionLoadError';

// Keep failed or superseded reads distinct from ready-empty rooms. Room data
// is rendered only when the selected scope's resource actually succeeded.
export default function WorkspaceRoomState({ resource, loadingLabel, children, onForbiddenRetry, forbiddenLabel }) {
  if (resource.status === 'loading' || resource.status === 'idle') return <p className="bh-loading" role="status">{loadingLabel}</p>;
  if (resource.status !== 'ready') return <>
    <SectionLoadError onRetry={resource.status === 'forbidden' && onForbiddenRetry ? onForbiddenRetry : resource.reload} />
    {resource.status === 'forbidden' && forbiddenLabel && <p role="status">{forbiddenLabel}</p>}
  </>;
  return typeof children === 'function' ? children(resource.data, resource.reload) : children;
}
