'use client';

import { useState, useEffect } from 'react';
import { BookmarkCard } from '@/components/BookmarkCard';
import type { Bookmark } from '@/lib/hooks';
import { SearchBar } from '@/components/SearchBar';

export default function SearchPage() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<(Bookmark & { matchSnippet?: string | null })[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const term = query.trim();
    const timer = setTimeout(async () => {
      setError(false);
      setSearched(Boolean(term));
      setResults([]);
      if (!term) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const response = await fetch(`/api/bookmarks/search?q=${encodeURIComponent(term)}`, { signal: controller.signal });
        if (!response.ok) throw new Error('Search failed');
        const data = await response.json();
        if (!controller.signal.aborted) setResults(data.bookmarks ?? []);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return (
    <div>
      <h2 className="text-2xl font-bold mb-6">Search Bookmarks</h2>
      <SearchBar value={query} onChange={setQuery} placeholder="Search by keyword or describe what you remember" />

      {loading && <p className="mt-4 text-muted-foreground">Searching...</p>}

      {error && <p role="alert">Search is temporarily unavailable.</p>}
      {!error && !loading && searched && results.length === 0 && (
        <div className="mt-8 text-center text-muted-foreground">
          <p>No results found for &ldquo;{query}&rdquo;</p>
          <p className="text-sm mt-1">Try different words that describe what you&apos;re looking for</p>
        </div>
      )}

      {!loading && results.length > 0 && (
        <div className="mt-6">
          <p className="text-sm text-muted-foreground mb-4">
            {results.length} result{results.length !== 1 ? 's' : ''}
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {results.map(bookmark => <BookmarkCard key={bookmark.id} bookmark={bookmark} />)}
          </div>
        </div>
      )}
    </div>
  );
}
