import { createContext, useContext } from 'react';

export type FavoriteType = 'tenant' | 'namespace' | 'topic' | 'subscription';

export interface Favorite {
    id: string;
    type: FavoriteType;
    name: string;
    path: string;
    // Additional context for display
    tenant?: string;
    namespace?: string;
    topic?: string;
}

interface FavoritesContextType {
    favorites: Favorite[];
    addFavorite: (favorite: Omit<Favorite, 'id'>) => void;
    removeFavorite: (id: string) => void;
    isFavorite: (type: FavoriteType, name: string, tenant?: string, namespace?: string, topic?: string) => boolean;
    toggleFavorite: (favorite: Omit<Favorite, 'id'>) => void;
}

export const FavoritesContext = createContext<FavoritesContextType | undefined>(undefined);

export function useFavorites() {
    const context = useContext(FavoritesContext);
    if (context === undefined) {
        throw new Error('useFavorites must be used within a FavoritesProvider');
    }
    return context;
}
