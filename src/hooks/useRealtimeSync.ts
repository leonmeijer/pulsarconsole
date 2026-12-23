import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getStoredAccessToken, useAuth } from '@/context/AuthContext';
import { queryKeys } from '@/api/hooks';

/**
 * Hook to manage a single WebSocket connection for real-time updates.
 * Invalidates TanStack Query caches based on incoming events.
 */
export function useRealtimeSync() {
    const queryClient = useQueryClient();
    const { isAuthenticated } = useAuth();

    useEffect(() => {
        if (!isAuthenticated) return;

        let activeSocket: WebSocket | undefined;
        let reconnectTimeout: ReturnType<typeof setTimeout> | undefined;

        const connect = () => {
            const token = getStoredAccessToken();
            if (!token) return;

            // Use wss:// if on https, otherwise ws://
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const host = window.location.host;
            const wsUrl = `${protocol}//${host}/api/v1/ws?token=${encodeURIComponent(token)}`;

            const socket = new WebSocket(wsUrl);
            activeSocket = socket;

            socket.onmessage = (event) => {
                try {
                    handleEvent(JSON.parse(event.data));
                } catch (e) {
                    console.error('Failed to parse WebSocket message:', e);
                }
            };

            socket.onclose = (event) => {
                activeSocket = undefined;

                // Don't reconnect if closed normally or if authentication failed
                if (event.code !== 1000 && event.code !== 4001) {
                    reconnectTimeout = setTimeout(connect, 5000);
                }
            };

            socket.onerror = () => {
                socket.close();
            };
        };

        const handleEvent = (event: { type: string; data?: Record<string, string> }) => {
            const { type, data } = event;

            switch (type) {
                case 'TENANTS_UPDATED':
                    queryClient.invalidateQueries({ queryKey: queryKeys.tenants });
                    queryClient.invalidateQueries({ queryKey: queryKeys.dashboardStats });
                    if (data?.tenant) {
                        queryClient.invalidateQueries({ queryKey: queryKeys.tenant(data.tenant) });
                    }
                    break;
                case 'NAMESPACES_UPDATED':
                    if (data?.tenant) {
                        queryClient.invalidateQueries({ queryKey: queryKeys.namespaces(data.tenant) });
                    } else {
                        // Invalidate all namespaces
                        queryClient.invalidateQueries({ queryKey: ['namespaces'] });
                    }
                    queryClient.invalidateQueries({ queryKey: queryKeys.dashboardStats });
                    break;
                case 'TOPICS_UPDATED':
                    if (data?.tenant && data?.namespace) {
                        queryClient.invalidateQueries({ queryKey: queryKeys.topics(data.tenant, data.namespace) });
                        if (data?.topic) {
                            queryClient.invalidateQueries({ queryKey: queryKeys.topic(data.tenant, data.namespace, data.topic) });
                        }
                    } else {
                        // Invalidate all topics
                        queryClient.invalidateQueries({ queryKey: ['topics'] });
                    }
                    queryClient.invalidateQueries({ queryKey: queryKeys.dashboardStats });
                    break;
                case 'AUDIT_LOGS_UPDATED':
                    queryClient.invalidateQueries({ queryKey: ['audit'] });
                    break;
                case 'NOTIFICATIONS_UPDATED':
                    queryClient.invalidateQueries({ queryKey: ['notifications'] });
                    break;
                case 'BROKERS_UPDATED':
                    queryClient.invalidateQueries({ queryKey: queryKeys.brokers });
                    break;
                case 'ERROR':
                    console.error('WebSocket error event:', data?.message);
                    break;
                default:
                    console.warn('Unknown real-time event type:', type);
            }
        };

        connect();

        return () => {
            clearTimeout(reconnectTimeout);
            if (activeSocket) {
                // A late close event must not reconnect after logout or unmount.
                activeSocket.onclose = null;
                activeSocket.onmessage = null;
                activeSocket.close(1000, 'Component unmounting');
            }
        };
    }, [isAuthenticated, queryClient]);
}
