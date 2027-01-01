import { useEffect, useRef, useState, type ComponentRef } from 'react';
import type { LayoutChangeEvent, ScrollView } from 'react-native';
import * as P from '../engine/party';
import type { PartyState } from '../engine/types';

/** Songs of the list to highlight, for "Show in list" of the overview. */
export interface Marks {
  partyId: string;
  keys: Set<string>;
  /** What they are, for example "Without “fast”: 22 min, 0:27 to 0:48". */
  label: string;
  /** The tag these songs lack: "Choose from the mix…" then starts with it. */
  tag?: string;
}

let last: (Marks & { id: string }) | null = null;
let count = 0;

/** Keeps the marks for the list that opens next; returns their id for its address. */
export function keepMarks(marks: Marks): string {
  const id = String(++count);
  last = { ...marks, id };
  return id;
}
// After a reload of the web page the id is from before: then nothing is marked.
const marksFor = (s: PartyState, id?: string) => (last && last.id === id && last.partyId === s.id ? last : null);

/** True if some of them are in the folded part of a live party's list. */
export function historyMarked(s: PartyState, id?: string): boolean {
  const m = marksFor(s, id);
  return !!m && s.manual.slice(0, Math.max(0, P.currentIndex(s))).some((i) => m.keys.has(i.key));
}

/** The party screen's side: the marks until the list changes, and scrolling to the first one. */
export function useMarks(s: PartyState, id?: string) {
  const [marked, setMarked] = useState<Marks | null>(() => marksFor(s, id));
  const keys = P.allItems(s).map((i) => i.key);
  const order = keys.join(' ');
  const [orderThen, setOrderThen] = useState(order);
  if (order !== orderThen) {
    setOrderThen(order);
    // Songs added at the end (a live party goes on) are no action of the user.
    if (marked && !order.startsWith(orderThen)) setMarked(null);
  }
  const listRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const still = useRef(true);
  const onUserScroll = () => void (still.current = false);
  // What stands above the songs (messages, for example) may still appear and push them down.
  useEffect(() => {
    const t = setTimeout(onUserScroll, 1500);
    return () => clearTimeout(t);
  }, []);
  return {
    marked,
    firstMarked: marked ? keys.find((k) => marked.keys.has(k)) : undefined,
    clearMarks: () => setMarked(null),
    listRef,
    onUserScroll,
    onMarkedLayout: (e: LayoutChangeEvent) => {
      if (still.current) listRef.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - 90), animated: false });
    },
  };
}
