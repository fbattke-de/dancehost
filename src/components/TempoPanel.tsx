import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import type { Track } from '../engine/types';
import { confirmBpm, isConfirmedBpm, isManualBpm, setBpm, useBpmValue } from '../lib/bpm';
import { formatMs } from '../lib/format';
import { offerUndo } from '../state/undo';
import { TagChips } from './SongTags';
import { useTapTempo } from './TapTempo';
import { Button, colors, styles } from './ui';

/** The tap pad's purple, and the lighter version the Confirm button flashes in. */
const PAD_BG = colors.padBg;
const PAD_BORDER = colors.padBorder;
const PAD_PRESSED = colors.padPressed;
const FLASH_BG = colors.padFlashBg;
const FLASH_BORDER = colors.padFlashBorder;
/** The orange Use button's beat flash: a lighter orange. */
const PRIMARY_FLASH = colors.padFlashText;

/** What a song's tempo is right now, in words: "184 bpm · online, not confirmed". */
export function tempoStatus(trackId: string, bpm: number | null | undefined): string {
  if (bpm === undefined) return 'Tempo not looked up yet';
  if (bpm === null) return 'No tempo known';
  const v = Math.round(bpm);
  if (isConfirmedBpm(trackId)) return `${v} bpm · confirmed`;
  if (isManualBpm(trackId)) return `${v} bpm · set by you`;
  return `${v} bpm · online, not confirmed`;
}

/**
 * A button that lights up on every beat of `bpm` while the song plays, so you can hear whether
 * the number fits the music. Tapping the pad moves the flashes onto your taps (`anchor`).
 * Its own component, so the flashing re-renders nothing else.
 */
function FlashButton({
  bpm,
  active,
  anchor,
  title,
  onPress,
  primary = false,
  style,
}: {
  bpm: number;
  active: boolean;
  anchor: React.MutableRefObject<number>;
  title: string;
  onPress: () => void;
  /** The orange main button; it flashes a lighter orange. */
  primary?: boolean;
  style?: object;
}) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!active || !(bpm >= 20)) {
      setOn(false);
      return;
    }
    const period = 60000 / bpm;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const now = Date.now();
      const phase = (((now - anchor.current) % period) + period) % period;
      const lit = phase < period * 0.4;
      setOn(lit);
      timer = setTimeout(tick, lit ? period * 0.4 - phase : period - phase);
    };
    tick();
    return () => clearTimeout(timer);
  }, [bpm, active, anchor]);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary
          ? {
              backgroundColor: on ? PRIMARY_FLASH : colors.accent,
              opacity: pressed ? 0.7 : 1,
            }
          : {
              borderWidth: 1,
              borderColor: on ? FLASH_BORDER : colors.border,
              backgroundColor: on ? FLASH_BG : 'transparent',
              opacity: pressed ? 0.7 : 1,
            },
        style,
      ]}
    >
      <Text style={[styles.buttonText, { color: primary ? colors.accentText : colors.text }]}>{title}</Text>
    </Pressable>
  );
}

/**
 * The one tempo panel, used in the song menu of a party or plan, for a song on the Tempos
 * screen, and in tap through. Tap along on the pad, or halve or double the known tempo, then
 * Use the value; or confirm the online tempo. Remount it (key) for another song.
 */
export function TempoPanel({
  track,
  playing,
  onPlayFrom25,
  title,
  subtitle,
  headerRight,
  next = false,
  onDone,
  onCancel,
  footer,
  plain = false,
}: {
  track: Track;
  /** This song is playing now: the Confirm button flashes on its beat. */
  playing: boolean;
  /** Shows "▶ From 25%" at the top. */
  onPlayFrom25?: () => void;
  title?: string;
  subtitle?: string;
  /** Replaces "▶ From 25%" (tap through shows its progress there). */
  headerRight?: React.ReactNode;
  /** Tap through: buttons say "& next ⏭", and Cancel becomes "Skip ⏭". */
  next?: boolean;
  /** After Use or Confirm stored the tempo; 'next': tap through went on without a new tempo. */
  onDone: (how: 'used' | 'confirmed' | 'next') => void;
  /** Cancel, or Skip in tap through. */
  onCancel: () => void;
  /** Extra row at the bottom (tap through: ⏮, next song, Stop). */
  footer?: React.ReactNode;
  /** Inside a sheet that already has its own background and padding. */
  plain?: boolean;
}) {
  const tapper = useTapTempo();
  const [factor, setFactor] = useState(1);
  const anchor = useRef(Date.now());
  const raw = useBpmValue(track.id);
  const known = raw != null ? Math.round(raw) : null;
  const online = known != null && !isManualBpm(track.id) ? known : null;
  // Either your taps, or the known tempo with ½ or ×2 (online or set by you).
  // ½ and ×2 never change a tapped tempo.
  const value = tapper.count ? tapper.bpm : known && factor !== 1 ? Math.round(known * factor) : null;
  const canUse = tapper.count ? tapper.ready : value != null;
  const nx = next ? ' & next ⏭' : '';

  const tap = () => {
    anchor.current = Date.now();
    tapper.tap();
    setFactor(1);
  };
  const reset = () => {
    tapper.reset();
    setFactor(1);
  };
  /** ½ or ×2 of the known tempo, instead of the taps so far; pressed again: off. */
  const scale = (by: number) => {
    tapper.reset();
    setFactor(factor === by ? 1 : by);
  };

  return (
    <View
      style={
        plain
          ? { gap: 10 }
          : {
              backgroundColor: colors.card,
              borderTopWidth: 1,
              borderTopColor: colors.divider,
              padding: 14,
              gap: 10,
            }
      }
    >
      <View style={styles.row}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={[styles.text, { fontWeight: '700' }]}>
            {title ?? track.name}
          </Text>
          <Text numberOfLines={1} style={styles.muted}>
            {subtitle ?? `${track.artists.join(', ')} · ${formatMs(track.durationMs)}`}
          </Text>
        </View>
        {headerRight ?? (onPlayFrom25 ? <Button kind="ghost" title="▶ From 25%" onPress={onPlayFrom25} /> : null)}
      </View>

      {/* Tags at the top: the tap pad and its buttons stay at the bottom, under the thumb. */}
      <TagChips tracks={[track]} />
      <View style={{ height: 1, backgroundColor: colors.divider }} />

      <View style={styles.row}>
        <Text style={[styles.muted, { flex: 1 }]}>Now: {tempoStatus(track.id, raw).replace(' · ', '\n')}</Text>
        {online != null ? (
          <FlashButton
            bpm={online}
            active={playing}
            anchor={anchor}
            title={`✓ Confirm ${online}${nx}`}
            onPress={() => {
              void confirmBpm(track.id).then((undo) => offerUndo(`${online} bpm confirmed`, undo));
              onDone('confirmed');
            }}
          />
        ) : null}
      </View>

      <Pressable
        // On the phone, count the tap the moment the finger lands (not on release): faster and more
        // exact, and a quick next tap can't swallow the previous one. On the web, clicks.
        {...(Platform.OS === 'web' ? { onPress: tap } : { onPressIn: tap })}
        android_disableSound
        style={({ pressed }) => ({
          height: 120,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: PAD_BORDER,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: pressed ? PAD_PRESSED : PAD_BG,
        })}
      >
        <Text style={[styles.title, { fontSize: 30 }]}>{value != null ? `${value} bpm` : 'Tap here on the beat'}</Text>
        <Text style={styles.muted}>{tapper.count < 4 ? 'Tap at least 4 times' : `${tapper.count} taps`}</Text>
      </Pressable>

      <View style={styles.row}>
        <Button
          kind={factor === 0.5 ? 'primary' : 'secondary'}
          title={`½${known ? ` → ${Math.round(known / 2)}` : ''}`}
          disabled={!known}
          onPress={() => scale(0.5)}
        />
        <Button
          kind={factor === 2 ? 'primary' : 'secondary'}
          title={`×2${known ? ` → ${known * 2}` : ''}`}
          disabled={!known}
          onPress={() => scale(2)}
        />
        <View style={{ flex: 1 }} />
        <Button kind="ghost" title="Reset taps" onPress={reset} />
      </View>

      <View style={styles.row}>
        <Button kind="secondary" title={next ? 'Skip ⏭' : 'Cancel'} style={{ flex: 1 }} onPress={onCancel} />
        {value != null && canUse ? (
          // Flashes on the beat of the value it would save, like Confirm.
          <FlashButton
            primary
            bpm={value}
            active={playing}
            anchor={anchor}
            title={`Use ${value}${nx}`}
            style={{ flex: 2 }}
            onPress={() => {
              void setBpm(track.id, value).then((undo) => offerUndo(`Tempo set to ${value} bpm`, undo));
              onDone('used');
            }}
          />
        ) : next ? (
          // Tap through without a new tempo (for example only tags set): go on to the next song.
          <Button title="Next ⏭" style={{ flex: 2 }} onPress={() => onDone('next')} />
        ) : (
          <Button title={`Use${nx}`} disabled style={{ flex: 2 }} onPress={() => {}} />
        )}
      </View>
      {footer}
    </View>
  );
}
