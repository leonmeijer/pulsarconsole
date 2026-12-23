import { useState, useEffect, type ReactNode } from 'react';
import { FavoritesContext, type Favorite, type FavoriteType } from './FavoritesContext';

const STORAGE_KEY = 'pulsar-favorites';

function generateId(type: FavoriteType, name: string, tenant?: string, namespace?: string, topic?: string): string {
    if (type === 'tenant') return `tenant:${name}`;
    if (type === 'namespace') return `namespace:${tenant}/${name}`;
    if (type === 'topic') return `topic:${tenant}/${namespace}/${name}`;
    return `subscription:${tenant}/${namespace}/${topic}/${name}`;
}

export function FavoritesProvider({ children }: { children: ReactNode }) {
    const [favorites, setFavorites] = useState<Favorite[]>(() => {
        const stored = localStorage.getItem(STORAGE_KEY);
        return stored ? JSON.parse(stored) : [];
    });

    useEffect(() => {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(favorites));
    }, [favorites]);

    const addFavorite = (favorite: Omit<Favorite, 'id'>) => {
        const id = generateId(favorite.type, favorite.name, favorite.tenant, favorite.namespace, favorite.topic);
        setFavorites(prev => {
            if (prev.some(f => f.id === id)) return prev;
            return [...prev, { ...favorite, id }];
        });
    };

    const removeFavorite = (id: string) => {
        setFavorites(prev => prev.filter(f => f.id !== id));
    };

    const isFavorite = (type: FavoriteType, name: string, tenant?: string, namespace?: string, topic?: string): boolean => {
        const id = generateId(type, name, tenant, namespace, topic);
        return favorites.some(f => f.id === id);
    };

    const toggleFavorite = (favorite: Omit<Favorite, 'id'>) => {
        const id = generateId(favorite.type, favorite.name, favorite.tenant, favorite.namespace, favorite.topic);
        if (favorites.some(f => f.id === id)) {
            removeFavorite(id);
        } else {
            addFavorite(favorite);
        }
    };

    return (
        <FavoritesContext.Provider value={{ favorites, addFavorite, removeFavorite, isFavorite, toggleFavorite }}>
            {children}
        </FavoritesContext.Provider>
    );
}
