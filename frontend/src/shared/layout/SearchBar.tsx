import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { useGlobalSearch } from '@/shared/search/useGlobalSearch';
import { CATEGORY_LABEL } from '@/shared/search/rules';
import type { SearchCategory, SearchResultItem } from '@/shared/search/entities';

const CATEGORY_ORDER: SearchCategory[] = ['project', 'screen', 'job', 'table', 'run'];
const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K';

/**
 * The top bar's search field, plus its results dropdown -- real navigation,
 * not a cosmetic input. Searches four real sources: the static screen/job
 * catalogs and (once the field has focus) the SQL Editor's table catalog
 * and Pipelines' run history, both existing endpoints. Selecting a result
 * navigates there; table/job/run results also carry enough state for the
 * destination screen to land on the specific thing that matched (see
 * useGlobalSearch's navState per category) instead of just the right
 * screen in general.
 */
export function SearchBar() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const [phoneOpen, setPhoneOpen] = useState(false);

  const { results, total } = useGlobalSearch(query, focused);
  const flat = useMemo<SearchResultItem[]>(
    () => CATEGORY_ORDER.flatMap((cat) => results[cat]),
    [results],
  );
  const open = focused && query.trim().length > 0;

  useEffect(() => setHighlighted(0), [query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        flushSync(() => setPhoneOpen(true));
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function select(item: SearchResultItem) {
    navigate(item.path, item.navState ? { state: item.navState } : undefined);
    setQuery('');
    setFocused(false);
    inputRef.current?.blur();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      setQuery('');
      e.currentTarget.blur();
      return;
    }
    if (!open || flat.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlighted((i) => (i + 1) % flat.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlighted((i) => (i - 1 + flat.length) % flat.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      select(flat[highlighted]);
    }
  }

  const inputVisible = phoneOpen || focused || query !== '';
  return (
    // On phones a magnifier button stands in for the field, which then
    // covers the bar while in use.
    <div className="flex flex-none sm:relative sm:ml-auto sm:min-w-0 sm:flex-[0_1_300px]">
      <button
        type="button"
        aria-label="Search"
        className="os-icon-btn sm:hidden"
        onClick={() => {
          flushSync(() => setPhoneOpen(true));
          inputRef.current?.focus();
        }}
      >
        <Search size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>

      <div
        className={`${inputVisible ? 'flex' : 'hidden'} absolute inset-x-4 top-2.5 z-40 sm:static sm:flex sm:w-full`}
        style={{ background: 'var(--canvas)', borderRadius: 'var(--radius-control)' }}
      >
        <div className="os-field flex w-full min-w-0 cursor-text items-center gap-2" style={{ paddingBlock: 0 }} onClick={() => inputRef.current?.focus()}>
          <Search size={16} strokeWidth={1.75} aria-hidden="true" className="flex-none" style={{ color: 'var(--text-muted)' }} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            placeholder="Search jobs, tables, runs"
            aria-label="Search screens, jobs, tables and runs"
            aria-expanded={open}
            aria-controls="search-results"
            aria-activedescendant={open && flat.length > 0 ? `search-${highlighted}` : undefined}
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              setPhoneOpen(false);
            }}
            onKeyDown={handleKeyDown}
            className="min-w-0 flex-1 bg-transparent placeholder:text-[var(--text-subtle)]"
            style={{ outline: 'none' }}
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              className="os-icon-btn -mr-1.5"
              style={{ width: 26, height: 26 }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setQuery('')}
            >
              <X size={14} aria-hidden="true" />
            </button>
          ) : (
            <span className="os-kbd hidden flex-none lg:block" aria-hidden="true">
              {SHORTCUT}
            </span>
          )}
        </div>
      </div>

      {open && (
        <div id="search-results" role="listbox" aria-label="Search results" className="os-popover absolute inset-x-4 top-14 max-h-[min(440px,70dvh)] overflow-y-auto sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[360px]">
          {total === 0 ? (
            <p className="m-0 px-2.5 py-2 text-[13px]" style={{ color: 'var(--text-muted)' }}>
              No matches for &ldquo;{query.trim()}&rdquo;.
            </p>
          ) : (
            CATEGORY_ORDER.filter((cat) => results[cat].length > 0).map((cat) => (
              <div key={cat} role="group" aria-label={CATEGORY_LABEL[cat]} className="pb-1.5 last:pb-0">
                <div className="os-label px-2.5 pb-1 pt-2">{CATEGORY_LABEL[cat]}</div>
                {results[cat].map((item) => {
                  const index = flat.indexOf(item);
                  return (
                    <div
                      key={item.id}
                      id={`search-${index}`}
                      role="option"
                      aria-selected={index === highlighted}
                      data-active={index === highlighted}
                      className="os-menu-item"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => select(item)}
                      onMouseEnter={() => setHighlighted(index)}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{item.title}</span>
                        {item.subtitle && (
                          <span className="block truncate text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                            {item.subtitle}
                          </span>
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
