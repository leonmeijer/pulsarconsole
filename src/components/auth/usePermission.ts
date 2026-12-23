import { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';

// Hook version for more complex use cases
export function usePermission(
  action: string,
  resourceLevel: string,
  resourcePath?: string
): { hasPermission: boolean | null; isLoading: boolean } {
  const { isAuthenticated, authRequired, checkPermission } = useAuth();
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;

    const check = async () => {
      setIsLoading(true);

      // If auth not required, allow everything
      if (!authRequired) {
        if (isMounted) {
          setHasPermission(true);
          setIsLoading(false);
        }
        return;
      }

      // If not authenticated, deny
      if (!isAuthenticated) {
        if (isMounted) {
          setHasPermission(false);
          setIsLoading(false);
        }
        return;
      }

      // Check permission via API (handles superuser role check on backend)
      const allowed = await checkPermission(action, resourceLevel, resourcePath);
      if (isMounted) {
        setHasPermission(allowed);
        setIsLoading(false);
      }
    };

    check();

    return () => {
      isMounted = false;
    };
  }, [action, resourceLevel, resourcePath, isAuthenticated, authRequired, checkPermission]);

  return { hasPermission, isLoading };
}
