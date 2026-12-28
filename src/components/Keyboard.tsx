import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Keyboard,
  Platform,
  ScrollView,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

/*
 * The on-screen keyboard covers the bottom of the app: neither Android (edge to edge), nor iOS, nor
 * phone browsers make the app smaller for it. KeyboardSpace keeps that part free, FormScroll then
 * scrolls the field you type in into view.
 */

/** Where the keyboard starts, in px from the top of the window; null while there is none. */
let keyboardTop: number | null = null;
/** Every KeyboardSpace on screen, the front one last. Only that one makes room. */
const spaces: object[] = [];
const watchers = new Set<() => void>();
const tellAll = () => watchers.forEach((w) => w());
const setTop = (top: number | null) => {
  if (top === keyboardTop) return;
  keyboardTop = top;
  tellAll();
};

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  if (Platform.OS === 'web') {
    const view = typeof window === 'undefined' ? null : window.visualViewport;
    if (!view) return;
    const look = () => {
      const top = view.offsetTop + view.height;
      const covered = document.documentElement.clientHeight - top;
      // Less than that is the browser's own bars. Zoomed in, the visible part says nothing.
      setTop(Math.abs(view.scale - 1) < 0.01 && covered > 100 ? top : null);
    };
    view.addEventListener('resize', look);
    view.addEventListener('scroll', look);
    return;
  }
  const ios = Platform.OS === 'ios';
  Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (e) => {
    if (ios) Keyboard.scheduleLayoutAnimation(e);
    setTop(e.endCoordinates.screenY);
  });
  Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', (e) => {
    if (ios && e) Keyboard.scheduleLayoutAnimation(e);
    setTop(null);
  });
}

function watch(w: () => void) {
  listen();
  watchers.add(w);
  return () => void watchers.delete(w);
}

/** Is the on-screen keyboard open? */
export function useKeyboardOpen(): boolean {
  return useSyncExternalStore(watch, () => keyboardTop !== null);
}

/**
 * Fills the window and keeps its content above the keyboard. One is around all screens (`screens`);
 * every Modal with a text field needs its own, because it is a window of its own.
 */
export function KeyboardSpace({
  screens = false,
  style,
  children,
}: {
  screens?: boolean;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const [id] = useState(() => ({}));
  useEffect(() => {
    if (screens) spaces.unshift(id);
    else spaces.push(id);
    tellAll();
    return () => {
      spaces.splice(spaces.indexOf(id), 1);
      tellAll();
    };
  }, [id, screens]);
  const top = useSyncExternalStore(watch, () => (spaces[spaces.length - 1] === id ? keyboardTop : null));
  const [end, setEnd] = useState(0);
  const space = top === null ? 0 : Math.max(0, end - top);
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[{ flex: 1 }, style, { paddingBottom: space }]}
      onLayout={(e) => setEnd(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}
    >
      {/* The keyboard also covers the phone's bottom bar: no extra gap for that. */}
      <SafeAreaInsetsContext.Provider value={space ? { ...insets, bottom: 0 } : insets}>
        {children}
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

/** Space left between the field and the edge of the visible part. */
const MARGIN = 12;

/** How far to scroll so that the field is inside the visible part (0: it is). */
export function scrollBy(field: { y: number; height: number }, view: { y: number; height: number }): number {
  const below = field.y + field.height + MARGIN - (view.y + view.height);
  const above = field.y - MARGIN - view.y;
  if (above < 0) return above;
  // A field taller than the visible part: show its start.
  return below > 0 ? Math.min(below, above) : 0;
}

type Measured = { measureInWindow: (done: (x: number, y: number, w: number, h: number) => void) => void };

/**
 * Props for a ScrollView or FlatList with text fields: the field you type in stays visible while the
 * keyboard is open, and buttons react to the first tap.
 */
export function useFieldInView() {
  const open = useKeyboardOpen();
  const list = useRef<any>(null);
  const offset = useRef(0);
  const look = useCallback(() => {
    if (keyboardTop === null) return;
    if (Platform.OS === 'web') {
      const field = document.activeElement;
      if (field && /^(INPUT|TEXTAREA)$/.test(field.tagName)) field.scrollIntoView({ block: 'nearest' });
      return;
    }
    const view = (list.current?.getNativeScrollRef?.() ?? list.current) as Measured | null;
    const field = view && (TextInput.State.currentlyFocusedInput() as Measured | null);
    if (!field) return;
    view.measureInWindow((_x, y, _w, height) =>
      field.measureInWindow((_fx, fy, _fw, fh) => {
        const by = scrollBy({ y: fy, height: fh }, { y, height });
        if (!by) return;
        const to = Math.max(0, offset.current + by);
        if (list.current?.scrollToOffset) list.current.scrollToOffset({ offset: to, animated: true });
        else list.current?.scrollTo?.({ y: to, animated: true });
      }),
    );
  }, []);
  useEffect(() => {
    if (open) look();
  }, [open, look]);
  return {
    ref: list,
    keyboardShouldPersistTaps: 'handled' as const,
    scrollEventThrottle: 32,
    onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = e.nativeEvent.contentOffset.y;
    },
    onLayout: (_: LayoutChangeEvent) => look(),
    onContentSizeChange: () => look(),
  };
}

/** A ScrollView for content with text fields (see useFieldInView). */
export function FormScroll(props: Omit<ScrollViewProps, 'ref'>) {
  return <ScrollView {...useFieldInView()} {...props} />;
}
