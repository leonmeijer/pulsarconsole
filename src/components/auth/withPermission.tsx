import PermissionGate from './PermissionGate';

// Higher-order component version
export function withPermission<P extends object>(
  WrappedComponent: React.ComponentType<P>,
  action: string,
  resourceLevel: string,
  resourcePath?: string
) {
  return function WithPermissionComponent(props: P) {
    return (
      <PermissionGate action={action} resourceLevel={resourceLevel} resourcePath={resourcePath}>
        <WrappedComponent {...props} />
      </PermissionGate>
    );
  };
}
