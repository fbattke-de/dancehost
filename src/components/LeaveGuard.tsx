import { router, usePreventRemove } from 'expo-router';
import React, { useEffect, useId, useState } from 'react';
import { Text, View } from 'react-native';
import { Sheet } from './Sheet';
import { Button, colors, styles } from './ui';

/** Editors with unsaved changes; the last one is on top and asks first (a filter inside a mix). */
const unsaved: string[] = [];

/**
 * Asks before unsaved changes are lost, on every way out of an editor screen: the back arrow, the
 * Android back button and gesture, the iPhone swipe and the browser's back button. When the page is
 * closed or reloaded, the browser asks in its own words.
 */
export function useLeaveGuard({
  changed,
  name,
  problem,
  saveTitle = 'Save and go back',
  onSave,
  onClose,
}: {
  /** There is something to lose. */
  changed: boolean;
  /** What is edited, for the question. */
  name: string;
  /** Why it can't be saved yet: then the button for it is grey. */
  problem?: string | null;
  saveTitle?: string;
  onSave: () => void;
  /** For an editor inside a screen: closes it. onSave closes it as well. */
  onClose?: () => void;
}) {
  const id = useId();
  const [left, setLeft] = useState(false);
  /** Where the user was going when the question came up. */
  const [going, setGoing] = useState<{ go: () => void } | null>(null);
  const on = changed && !left;
  useEffect(() => {
    if (!on) return;
    unsaved.push(id);
    return () => void unsaved.splice(unsaved.indexOf(id), 1);
  }, [on, id]);
  const allow = usePreventRemove(on, ({ repeat }) => {
    if (unsaved[unsaved.length - 1] === id) setGoing({ go: onClose ?? repeat });
  });

  /** Leaves without a question: the changes are saved, copied or not wanted. */
  const leave = (go: () => void = () => (router.canGoBack() ? router.back() : router.replace('/rules'))) => {
    setGoing(null);
    if (!onClose) {
      setLeft(true);
      allow();
    }
    go();
  };
  /** Closes an editor inside a screen, with the question if needed. */
  const close = () => {
    if (on) setGoing({ go: onClose! });
    else onClose!();
  };
  const stay = () => setGoing(null);
  const question = (
    <Sheet visible={!!going && on} onClose={stay}>
      <Text style={[styles.title, { fontSize: 18 }]}>Save your changes?</Text>
      <Text style={[styles.text, { marginTop: 8 }]}>You changed {name}.</Text>
      {problem ? (
        <Text style={[styles.text, { marginTop: 8, color: colors.warn }]}>It can't be saved yet: {problem}</Text>
      ) : null}
      <View style={{ gap: 10, marginTop: 18 }}>
        <Button
          title={saveTitle}
          disabled={!!problem}
          onPress={() => {
            onSave();
            if (onClose) stay();
            else leave(going?.go);
          }}
        />
        <Button kind="secondary" title="Discard changes" color={colors.danger} onPress={() => leave(going?.go)} />
        <Button kind="ghost" title="Keep editing" onPress={stay} />
      </View>
    </Sheet>
  );
  return { leave, close, question };
}
