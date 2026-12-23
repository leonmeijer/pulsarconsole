import { createContext, useContext } from 'react';

// =============================================================================
// Types
// =============================================================================

export interface UserRole {
  id: string;
  name: string;
}

export interface User {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  is_active: boolean;
  is_global_admin?: boolean;
  roles?: UserRole[];
}

export interface AuthTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export interface OIDCProvider {
  id: string;
  name: string;
  issuer_url: string;
  login_url?: string;
}

export interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  authRequired: boolean;
  providers: OIDCProvider[];
  hasAccess: boolean; // User has at least one role or is superuser
}

export interface AuthContextType extends AuthState {
  login: (environmentId: string, redirectUri: string) => Promise<string>;
  handleCallback: (code: string, state: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  checkPermission: (action: string, resourceLevel: string, resourcePath?: string) => Promise<boolean>;
}

// =============================================================================
// Storage Keys
// =============================================================================

export const STORAGE_KEYS = {
  ACCESS_TOKEN: 'pulsar_console_access_token',
  REFRESH_TOKEN: 'pulsar_console_refresh_token',
  USER: 'pulsar_console_user',
  TOKEN_EXPIRY: 'pulsar_console_token_expiry',
};

// =============================================================================
// Context
// =============================================================================

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

// =============================================================================
// Helper to get token for API client
// =============================================================================

export function getStoredAccessToken(): string | null {
  return localStorage.getItem(STORAGE_KEYS.ACCESS_TOKEN);
}
