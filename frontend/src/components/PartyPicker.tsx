import { Combobox, ComboboxInput, ComboboxOption, ComboboxOptions } from '@headlessui/react';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Page, PartySummary } from '../api/types';
import { inputClass } from './ui';

interface Props {
  id?: string;
  value: { id: number; name: string } | null;
  onChange: (party: { id: number; name: string } | null) => void;
  disabled?: boolean;
}

/** Searchable counterparty selector backed by the API, so it scales past a plain dropdown. */
export function PartyPicker({ id, value, onChange, disabled }: Props) {
  const [input, setInput] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(input), 250);
    return () => clearTimeout(t);
  }, [input]);

  const { data } = useQuery({
    queryKey: ['party-picker', debounced],
    queryFn: () => api.get<Page<PartySummary>>('/parties', { q: debounced, pageSize: 20 }),
  });

  return (
    <Combobox value={value} onChange={onChange} by="id" immediate disabled={disabled}>
      <div className="relative">
        <ComboboxInput
          id={id}
          className={inputClass}
          placeholder="Search counterparties…"
          displayValue={(p: { name: string } | null) => p?.name ?? ''}
          onChange={(e) => setInput(e.target.value)}
        />
        {/* anchor renders the list in a portal, so the next card (which is its own stacking layer) can't cover it. */}
        <ComboboxOptions
          anchor={{ to: 'bottom start', gap: 4 }}
          className="z-50 max-h-60 w-(--input-width) overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg empty:invisible"
        >
          {data?.items.length === 0 && <div className="px-3 py-2 text-slate-500">No matches</div>}
          {data?.items.map((p) => (
            <ComboboxOption key={p.id} value={{ id: p.id, name: p.name }} className="cursor-pointer px-3 py-2 data-focus:bg-violet-50">
              {p.name}
            </ComboboxOption>
          ))}
        </ComboboxOptions>
      </div>
    </Combobox>
  );
}
