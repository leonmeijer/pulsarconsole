import { renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRealtimeSync } from './useRealtimeSync';

vi.mock('@/context/AuthContext', () => ({
    useAuth: () => ({ isAuthenticated: true }),
    getStoredAccessToken: () => 'test-only',
}));

class TestSocket {
    static connections: TestSocket[] = [];
    onclose: ((event: { code: number }) => void) | null = null;
    close = vi.fn();

    constructor() {
        TestSocket.connections.push(this);
    }
}

function mountSync() {
    const client = new QueryClient();
    return renderHook(useRealtimeSync, {
        wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
    });
}

describe('real-time connection', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        TestSocket.connections = [];
        vi.stubGlobal('WebSocket', TestSocket);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    it('reconnects after a network failure and cancels pending retries on unmount', () => {
        const { unmount } = mountSync();
        TestSocket.connections[0].onclose?.({ code: 1006 });
        vi.advanceTimersByTime(5000);
        expect(TestSocket.connections).toHaveLength(2);
        TestSocket.connections[1].onclose?.({ code: 1006 });
        unmount();
        vi.advanceTimersByTime(5000);
        expect(TestSocket.connections).toHaveLength(2);
    });

    it('ignores a delayed close event after unmounting', () => {
        const { unmount } = mountSync();
        const socket = TestSocket.connections[0];
        unmount();
        expect(socket.close).toHaveBeenCalledOnce();
        socket.onclose?.({ code: 1006 });
        vi.advanceTimersByTime(5000);
        expect(TestSocket.connections).toHaveLength(1);
    });
});
