import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { router } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Image, Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Banner, Button, colors, Loading, notify, styles } from '../../components/ui';
import { POLL_MS, SWITCH_EARLY_MS } from '../../engine/follow';
import { choiceOf, songEnded, type Playing } from '../../engine/newSongs';
import type { Track } from '../../engine/types';
import { noDevice } from '../../lib/errors';
import { useNewSongs } from '../../state/newSongs';
import { useParty } from '../../state/party';

/** A second tap this soon after the last one was meant for the song before. */
const DOUBLE_TAP_MS = 400;
/** Copy or Skip this soon after a song ended by itself was meant for that song. */
const LATE_TAP_MS = 1_000;
/** Where a song starts, unless it is to play from its beginning. */
const QUARTER = 0.25;
/** So long after a song was started, Spotify may still report the one before. */
const STARTING_MS = 6_000;

/**
 * Where a song was at a moment. moving: it plays and goes on from there. starting: Spotify hasn't
 * reported it yet, so it stands where it will begin.
 */
interface Position {
  uri: string;
  ms: number;
  at: number;
  moving: boolean;
  starting?: boolean;
}
const NO_SONG: Position = { uri: '', ms: 0, at: 0, moving: false };
const msAt = (p: Position, now: number) => p.ms + (p.moving ? Math.max(0, now - p.at) : 0);

/** Where the song is now. Moves on by itself between two checks. */
function useMs(position: Position): number {
  const [now, setNow] = useState(0);
  const { moving } = position;
  useEffect(() => {
    if (!moving) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [moving]);
  return msAt(position, now);
}

/** How far the song is. */
function SongBar({ position, durationMs }: { position: Position; durationMs: number }) {
  const ms = useMs(position);
  const percent = durationMs ? Math.min(100, (ms / durationMs) * 100) : 0;
  return (
    <View
      accessibilityLabel="Position in the song"
      style={{ height: 5, marginHorizontal: 6, borderRadius: 3, backgroundColor: colors.cardAlt }}
    >
      <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.auto, width: `${percent}%` }} />
    </View>
  );
}

/** From here on there is no jumping forward. */
const LAST_JUMP = 0.7;
const JUMP = 0.25;

function ForwardButton({
  position,
  durationMs,
  size,
  onPress,
}: {
  position: Position;
  durationMs: number;
  size: number;
  onPress: () => void;
}) {
  const ms = useMs(position);
  return (
    <BigButton
      icon="fast-forward"
      title="Forward 25%"
      bg={colors.cardAlt}
      size={size}
      disabled={!(position.moving || position.starting) || ms >= durationMs * LAST_JUMP}
      onPress={onPress}
    />
  );
}

/**
 * Plays the songs of the round one after another. A party waits meanwhile, as in tap through.
 * from: where the song starts (0 to 1). onEnd: it has played to its end; false if nothing follows.
 * ended: the last song has played to its end. position: for the bar.
 */
function useRoundPlayer(track: Track | null, round: string, from: number, onEnd: () => boolean) {
  const party = useParty();
  const pb = party.playback;
  const [ended, setEnded] = useState(false);
  /** The songs started here. */
  const mine = useRef(new Set<string>());
  const last = useRef({ uri: '', at: 0, start: Promise.resolve() as Promise<void> });
  const [position, setPosition] = useState<Position>(NO_SONG);
  /** The same, for taps that follow each other faster than the screen changes. */
  const place = useRef(NO_SONG);
  const put = (p: Position) => {
    place.current = p;
    setPosition(p);
  };
  /** The last start or jump: where the song should be since then. done: Spotify has carried it out. */
  const sent = useRef({ ms: 0, at: 0, done: true });
  /** The jumps under way, and where the next one goes. While a song starts, that waits here. */
  const jumping = useRef<Promise<void> | null>(null);
  const jumpNext = useRef<number | null>(null);
  /** The current song while it plays, and the timer that goes on right before Spotify would. */
  const seen = useRef<Playing | null>(null);
  const endTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watch = (s: Playing | null) => {
    if (endTimer.current) clearTimeout(endTimer.current);
    endTimer.current = null;
    seen.current = s;
    const left = s ? s.endsAt - Date.now() : Infinity;
    if (left < POLL_MS + 1_500) endTimer.current = setTimeout(() => finish(true), Math.max(0, left - SWITCH_EARLY_MS));
  };
  const now = useRef(party);
  const goOn = useRef(onEnd);
  useEffect(() => {
    now.current = party;
    goOn.current = onEnd;
  });
  /** The song is over: the next one starts, or nothing does. */
  const finish = (playing: boolean) => {
    watch(null);
    if (goOn.current()) return;
    setEnded(true);
    if (playing) void now.current.pause();
  };

  const play = (t: Track, from: number) => {
    setEnded(false);
    mine.current.add(t.uri);
    watch(null);
    const at = Date.now();
    const ms = Math.round(t.durationMs * from);
    // The bar waits there until the song has started.
    put({ uri: t.uri, ms, at, moving: false, starting: true });
    sent.current = { ms, at, done: false };
    jumpNext.current = null;
    const me = { uri: t.uri, at, start: Promise.resolve() };
    const over = () => last.current !== me || !me.at; // Another start, or the user left.
    last.current = me;
    me.start = (async () => {
      // A jump still on its way must not arrive after the start and move the new song.
      if (jumping.current) await Promise.race([jumping.current, new Promise((r) => setTimeout(r, 1_000))]);
      if (over()) return;
      const there = await now.current.playTrackAt(t.uri, ms);
      if (over()) return;
      const target = jumpNext.current;
      if (!there) {
        // Not started, or not seen yet: the next check tells.
        jumpNext.current = null;
        sent.current = { ms: 0, at: 0, done: true };
        put({ uri: t.uri, ms, at, moving: false });
        return;
      }
      const begun: Position = { uri: t.uri, ms, at: Date.now(), moving: true };
      if (target === null) {
        sent.current.done = true;
        put(begun);
        watch({ uri: t.uri, endsAt: begun.at + t.durationMs - ms, durationMs: t.durationMs });
      } else {
        // Tapped Forward while the song was starting: now it can go.
        sent.current = { ms: target, at: begun.at, done: false };
        put({ ...begun, ms: target });
        send(begun);
      }
    })();
  };
  /** Sends the jumps, one request at a time, always to the latest place. back: where the song is without them. */
  const send = (back: Position) => {
    if (jumping.current) return;
    jumping.current = (async () => {
      while (jumpNext.current !== null) {
        const target = jumpNext.current;
        const order = sent.current;
        jumpNext.current = null;
        const ok = await now.current.jumpTo(target);
        if (ok) {
          order.done = true;
          const { uri, moving } = place.current;
          if (track && uri === track.uri && moving && jumpNext.current === null)
            watch({ uri, endsAt: Date.now() + track.durationMs - target, durationMs: track.durationMs });
        } else if (jumpNext.current === null && sent.current === order) {
          // Not moved: back to where the song still is. The next check says it exactly.
          sent.current = { ms: 0, at: 0, done: true };
          put(back);
        }
      }
      jumping.current = null;
    })();
  };
  /** Jumps ahead by a quarter of the song. Quick taps add up, also while the song is still starting. */
  const forward = () => {
    const at = Date.now();
    const from = place.current;
    if (!track || from.uri !== track.uri || !(from.moving || from.starting)) return;
    const ms = msAt(from, at);
    if (ms >= track.durationMs * LAST_JUMP) return;
    const to = Math.round(ms + track.durationMs * JUMP);
    put({ ...from, ms: to, at });
    jumpNext.current = to;
    if (from.starting) return;
    watch(null);
    sent.current = { ms: to, at, done: false };
    send(from);
  };
  /** Pauses what was started here, also a song that is only just starting. */
  const stop = async () => {
    const { at, start } = last.current;
    if (!at) return;
    last.current.at = 0;
    jumpNext.current = null;
    watch(null);
    const starting = Date.now() - at < STARTING_MS;
    if (starting) await start;
    const { playback, error, pause } = now.current;
    const playing = playback?.isPlaying ? playback.trackUri : null;
    if ((starting && !error) || (playing && mine.current.has(playing))) await pause();
  };

  useEffect(() => {
    if (track) play(track, from);
    else void stop();
    // Once per song of the round, also when going back to one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => void stop(), []);

  /** Just after a start or jump, a report can still be from before it. */
  const outdated = (progressMs: number, at: number) => {
    const { ms, at: sentAt, done } = sent.current;
    const since = at - sentAt;
    return since < STARTING_MS && !(done && progressMs > ms - 3_000 && progressMs < ms + since + 1_000);
  };

  // At the end of a song Spotify may stop, start it again or go on with something else.
  const uri = track?.uri;
  const length = track?.durationMs ?? 0;
  useEffect(() => {
    const at = Date.now();
    if (!uri || !pb) return;
    if (seen.current && at - last.current.at >= STARTING_MS && songEnded(seen.current, pb, at))
      return finish(pb.isPlaying);
    const durationMs = pb.durationMs || length;
    if (pb.trackUri === uri && outdated(pb.progressMs, at)) return;
    if (pb.trackUri === uri && pb.isPlaying) watch({ uri, endsAt: at + durationMs - pb.progressMs, durationMs });
    // Paused, or the user chose another song in Spotify. (Just after a start, it is the song before.)
    else if (pb.trackUri === uri || at - last.current.at >= STARTING_MS) watch(null);
    // Once per check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uri, pb]);

  useEffect(() => {
    if (!uri) return;
    const at = Date.now();
    const p = place.current;
    if (p.starting) return;
    if (pb?.trackUri !== uri) {
      // Another song or none: stand still. Just after a start, the report can be from before it.
      if (p.uri === uri && p.moving && sent.current.done && at - sent.current.at > STARTING_MS)
        put({ uri, ms: msAt(p, at), at, moving: false });
      return;
    }
    if (outdated(pb.progressMs, at)) return;
    put({ uri, ms: pb.progressMs, at, moving: pb.isPlaying });
  }, [uri, pb]);

  // Until the new song is started, nothing may be left of the one before.
  let shown = NO_SONG;
  if (track && ended) shown = { uri: track.uri, ms: track.durationMs, at: 0, moving: false };
  else if (track && position.uri !== track.uri)
    shown = { uri: track.uri, ms: track.durationMs * from, at: 0, moving: false, starting: true };
  else if (track) shown = position;
  return {
    ended,
    position: shown,
    forward,
    /** The round ends: a jump that still waits for the song to start isn't wanted any more. */
    dropJump: () => {
      jumpNext.current = null;
      if (place.current.starting) put({ ...place.current, ms: sent.current.ms });
    },
    restart: () => track && play(track, 0),
  };
}

/** So long a song that ended undecided can still be decided at the top. */
const PREVIOUS_MS = 30_000;
/** Above and below the buttons of that panel, and the line that runs down. */
const PREVIOUS_PAD = 7;
const PREVIOUS_LINE = 3;
/** Between the parts of the screen. */
const GAP = 8;

/** Its height: fixed, so that the screen below is divided right at once. */
function previousHeight(fontScale: number) {
  return Math.max(46, Math.ceil(40 * Math.min(fontScale, 1.4))) + 2 * PREVIOUS_PAD + PREVIOUS_LINE + 3;
}

/** The song before ended without a choice: it can still be copied or skipped here, until the time is up. */
function PreviousPanel({
  name,
  until,
  height,
  onChoose,
  onOver,
}: {
  name: string;
  until: number;
  height: number;
  onChoose: (what: 'copy' | 'skip') => void;
  onOver: () => void;
}) {
  const { width } = useWindowDimensions();
  const [left, setLeft] = useState(PREVIOUS_MS);
  const over = useRef(onOver);
  useEffect(() => {
    over.current = onOver;
  });
  // By the clock: no timer runs while the app is in the background.
  useEffect(() => {
    const id = setInterval(() => {
      const ms = until - Date.now();
      setLeft(ms);
      if (ms <= 0) over.current();
    }, 250);
    return () => clearInterval(id);
  }, [until]);
  useEffect(() => {
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(`Previous song: ${name}. Copy or skip it.`);
  }, [name, until]);
  const button = (what: 'copy' | 'skip', title: string, bg: string, fg: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title} ${name}`}
      onPress={() => onChoose(what)}
      style={({ pressed }) => ({
        width: width < 380 ? 66 : 78,
        height: 46,
        borderRadius: 12,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={{ color: fg, fontSize: 16, fontWeight: '700' }}>
        {title}
      </Text>
    </Pressable>
  );
  return (
    <View
      role={Platform.OS === 'web' ? 'alert' : undefined}
      style={{
        height,
        borderRadius: 14,
        borderWidth: 1.5,
        borderColor: colors.previousBorder,
        backgroundColor: colors.padBg,
        overflow: 'hidden',
      }}
    >
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 8 }}>
        <Text
          numberOfLines={2}
          maxFontSizeMultiplier={1.4}
          style={{ flex: 1, minWidth: 0, color: colors.previousText, fontSize: 15, lineHeight: 20 }}
        >
          Previous: <Text style={{ color: colors.text, fontWeight: '700' }}>{name}</Text>
        </Text>
        {button('copy', 'Copy', colors.accent, colors.accentText)}
        {button('skip', 'Skip', colors.previousSkip, '#FFFFFF')}
      </View>
      <View style={{ height: PREVIOUS_LINE, backgroundColor: colors.padPressed }}>
        <View
          style={{
            height: PREVIOUS_LINE,
            backgroundColor: colors.auto,
            width: `${Math.min(100, Math.max(0, (left / PREVIOUS_MS) * 100))}%`,
          }}
        />
      </View>
    </View>
  );
}

function BigButton({
  icon,
  title,
  detail,
  note,
  bg,
  fg = colors.text,
  size,
  room,
  disabled,
  onPress,
}: {
  icon: React.ComponentProps<typeof MaterialIcons>['name'];
  title: string;
  detail?: string;
  /** A label at the top, such as "✓ Your choice". */
  note?: { text: string; color: string } | null;
  bg: string;
  fg?: string;
  size: number;
  /** The button is only this high for now: the icon shrinks to fit. */
  room?: number;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { fontScale } = useWindowDimensions();
  const titleSize = size > 48 ? 21 : 18;
  const noteTop = size > 48 ? 12 : 6;
  let iconSize = size;
  let showDetail = !!detail;
  let top = 8;
  if (room !== undefined) {
    if (note) top = noteTop + 10 + 18 * fontScale;
    const free = room - top - 8 - titleSize * 1.4 * fontScale;
    const detailHeight = 13 * 1.4 * fontScale;
    showDetail = showDetail && free >= detailHeight;
    iconSize = Math.min(size, free - (showDetail ? detailHeight : 0));
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 0,
        borderRadius: 16,
        backgroundColor: bg,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 8,
        paddingTop: top,
        overflow: 'hidden',
        opacity: disabled ? 0.35 : pressed ? 0.75 : 1,
      })}
    >
      {note ? (
        <View
          style={{
            position: 'absolute',
            top: noteTop,
            backgroundColor: colors.bg,
            borderRadius: 14,
            paddingHorizontal: 10,
            paddingVertical: 3,
          }}
        >
          <Text numberOfLines={1} style={{ color: note.color, fontSize: 13, fontWeight: '700' }}>
            {note.text}
          </Text>
        </View>
      ) : null}
      {iconSize >= 14 ? <MaterialIcons name={icon} size={iconSize} color={fg} /> : null}
      <Text numberOfLines={1} style={{ color: fg, fontSize: titleSize, fontWeight: '700' }}>
        {title}
      </Text>
      {showDetail ? (
        <Text numberOfLines={1} style={{ color: fg, opacity: 0.75, fontSize: 13, maxWidth: '100%' }}>
          {detail}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * Where the next songs start after Copy, Skip or Go back: at the start, or 25 % in. A tap anywhere switches.
 * The two choices are below each other. Where the label doesn't fit above them, it goes to their left.
 */
function StartSwitch({ fromStart, small, onChange }: { fromStart: boolean; small: boolean; onChange: () => void }) {
  const { fontScale } = useWindowDimensions();
  const [height, setHeight] = useState(small ? 70 : 140);
  const scale = Math.min(fontScale, 1.4);
  const line = 1.35 * scale;
  const labelSize = 16;
  // Around the label and the track: 8 + 8 at the edges, 6 between them. The track has 3 + 3 inside.
  const above = height - 22 - labelSize * line - 6;
  const beside = above < 2 * (13 * line + 6);
  const partHeight = Math.max(12, Math.min(34, (beside ? height - 12 - 6 : above) / 2));
  const fontSize = Math.min(beside ? 13 : 14, partHeight / line);
  const part = (label: string, on: boolean) => (
    <View
      style={{
        height: partHeight,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 9,
        paddingHorizontal: 5,
        backgroundColor: on ? colors.auto : 'transparent',
      }}
    >
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1.4}
        style={{ color: on ? colors.accentText : colors.muted, fontSize, fontWeight: '700' }}
      >
        {label}
      </Text>
    </View>
  );
  return (
    <Pressable
      role="switch"
      aria-checked={fromStart}
      aria-label={`Jump in at: ${fromStart ? 'Start' : '25%'}`}
      onPress={onChange}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 0,
        borderRadius: 16,
        backgroundColor: colors.cardAlt,
        // As in BigButton, so that both columns are divided alike.
        padding: 8,
        overflow: 'hidden',
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <View
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 8,
          right: 8,
          flexDirection: beside ? 'row' : 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: beside ? 8 : 6,
        }}
      >
        <Text
          numberOfLines={beside ? 2 : 1}
          maxFontSizeMultiplier={1.4}
          style={{
            color: colors.text,
            fontSize: beside ? Math.min(15, (height - 8) / 2 / line) : labelSize,
            fontWeight: '700',
            textAlign: 'center',
          }}
        >
          {beside ? 'Jump\nin at' : 'Jump in at'}
        </Text>
        <View
          style={{
            ...(beside ? { flex: 1, minWidth: 0 } : { width: '100%' }),
            padding: 3,
            borderRadius: 12,
            backgroundColor: colors.bg,
          }}
        >
          {part('Start', fromStart)}
          {part('25%', !fromStart)}
        </View>
      </View>
    </Pressable>
  );
}

/** One new song after another: copy it, skip it, go back or hear it from the start. */
export default function ListenScreen() {
  const ns = useNewSongs();
  const party = useParty();
  const insets = useSafeAreaInsets();
  const { height, fontScale } = useWindowDimensions();
  const { round, target, open } = ns;
  const item = round?.songs[round.index] ?? null;
  const endedAt = useRef(0);
  /** The song that ended last without a choice, while it can still be decided at the top. */
  const [previous, setPrevious] = useState<{ index: number; until: number } | null>(null);
  const { ended, position, forward, dropJump, restart } = useRoundPlayer(
    item?.track ?? null,
    `${round?.index}`,
    // Nobody chose anything for the song before: the next one plays in full.
    round?.played || ns.fromStart ? 0 : QUARTER,
    () => {
      const on = ns.pass();
      if (!on) return false;
      endedAt.current = Date.now();
      if (round && !choiceOf(open, item?.track)) setPrevious({ index: round.index, until: Date.now() + PREVIOUS_MS });
      return true;
    },
  );
  const lastTap = useRef(0);
  /** The height of the buttons without the panel. */
  const [full, setFull] = useState(0);

  // Opened by its address, or after a reload: the start screen offers to continue.
  const going = useRef(false);
  const missing = !round;
  useEffect(() => {
    if (missing && !going.current) router.dismissTo('/new-songs');
  }, [missing]);
  const leave = useRef(ns.leave);
  const clearError = useRef(party.clearError);
  useEffect(() => {
    leave.current = ns.leave;
    clearError.current = party.clearError;
  });
  useEffect(
    () => () => {
      leave.current();
      clearError.current();
    },
    [],
  );
  if (!round || !target) return <Loading />;

  const { index, songs, before } = round;
  const total = before + songs.length;
  const number = Math.min(before + index + 1, total);
  const choice = choiceOf(open, item?.track);
  const adding = ns.waiting;
  const skipped = open.filter((d) => d.what === 'skip').length;
  const icon = height < 560 ? 40 : height < 700 ? 60 : 84;
  const small = height < 560;
  const half = height < 560 ? 18 : height < 700 ? 24 : 44;
  // This screen has no play button. After the last song nothing is left to play.
  const error = party.error === noDevice() ? (item ? noDevice('tap Restart') : null) : party.error;
  /** One tap decides one song, however fast the next one follows. */
  const once = (fn: () => void) => () => {
    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS || ns.ending) return;
    lastTap.current = now;
    fn();
  };
  /** A tap just after the song ended by itself is for that song. */
  const choose = (what: 'copy' | 'skip') =>
    once(() => {
      const late = Date.now() - endedAt.current < LATE_TAP_MS;
      endedAt.current = 0;
      if (!late) return ns.choose(what);
      ns.choose(what, index - 1);
      if (previous?.index === index - 1) setPrevious(null);
    });
  const back = once(() => {
    if (previous && previous.index >= index - 1) setPrevious(null);
    ns.back();
  });
  const earlier = previous && !ns.ending ? songs[previous.index] : undefined;
  const panel = previousHeight(fontScale);
  // While the panel shows, only Copy and Skip get lower: everything below stays where it is.
  const lower = earlier && full ? (full - GAP) / 2 : undefined;
  const room = lower === undefined ? undefined : lower - panel - GAP;
  const end = async () => {
    going.current = true;
    setPrevious(null);
    dropJump();
    try {
      await ns.end();
      router.replace('/new-songs/added');
    } catch (e) {
      going.current = false;
      notify(
        'Could not add the songs',
        `${e instanceof Error ? e.message : String(e)}\n\nYour choices are kept. Try again.`,
      );
    }
  };

  return (
    <View style={[styles.screen, { alignItems: 'center', paddingTop: insets.top }]}>
      <View style={{ flex: 1, width: '100%', maxWidth: 720, padding: 10, gap: GAP }}>
        {previous && earlier ? (
          <PreviousPanel
            // Another song: a new panel with its own time.
            key={previous.until}
            name={earlier.track.name}
            until={previous.until}
            height={panel}
            onChoose={(what) =>
              once(() => {
                ns.choose(what, previous.index);
                setPrevious(null);
              })()
            }
            onOver={() => setPrevious(null)}
          />
        ) : null}
        <View style={[styles.row, { gap: 12, paddingHorizontal: 6, paddingTop: small ? 0 : 6 }]}>
          <Image
            source={item?.track.imageUrl ? { uri: item.track.imageUrl } : undefined}
            style={{
              width: small ? 40 : 60,
              height: small ? 40 : 60,
              borderRadius: 6,
              backgroundColor: colors.cardAlt,
            }}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={small ? 1 : 2} style={[styles.title, { fontSize: 19 }]}>
              {item ? item.track.name : 'That was the last song'}
            </Text>
            <Text numberOfLines={1} style={[styles.muted, { fontSize: 14 }]}>
              {ended ? 'Song ended · ' : ''}
              {item ? item.track.artists.join(', ') : 'Go back to change a choice, or end.'}
            </Text>
          </View>
          <Text style={{ color: colors.text, fontSize: 25, fontWeight: '700' }}>
            {number}
            <Text style={{ color: colors.muted }}>/{total}</Text>
          </Text>
        </View>
        <SongBar position={position} durationMs={item?.track.durationMs ?? 0} />
        {error ? <Banner text={error} color={colors.danger} onClose={party.clearError} /> : null}

        <View
          style={{ flex: 1, minHeight: 0, gap: GAP, marginTop: 4 }}
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height + (earlier ? panel + GAP : 0);
            setFull((prev) => (Math.abs(prev - h) < 1 ? prev : h));
          }}
        >
          <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 8 }}>
            <BigButton
              icon="add"
              title="Copy"
              detail={`to ${target.name}`}
              note={choice === 'copy' ? { text: '✓ Your choice', color: colors.accent } : null}
              bg={colors.accent}
              fg={colors.accentText}
              size={icon}
              room={room}
              disabled={!item}
              onPress={choose('copy')}
            />
            <BigButton
              icon="skip-next"
              title="Skip"
              note={
                choice === 'skip'
                  ? { text: '✓ Your choice', color: colors.text }
                  : item?.skippedBefore && !choice
                    ? { text: 'Previously skipped', color: colors.text }
                    : null
              }
              bg={colors.padPressed}
              size={icon}
              room={room}
              disabled={!item}
              onPress={choose('skip')}
            />
          </View>
          <View
            style={{
              ...(lower === undefined ? { flex: 1, minHeight: 0 } : { height: lower }),
              flexDirection: 'row',
              gap: 8,
            }}
          >
            <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
              <BigButton
                icon="skip-previous"
                title="Go back"
                bg={colors.cardAlt}
                size={half}
                disabled={index === 0}
                onPress={back}
              />
              <StartSwitch
                fromStart={ns.fromStart}
                small={height < 700}
                onChange={() => ns.setFromStart(!ns.fromStart)}
              />
            </View>
            <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
              <ForwardButton
                position={position}
                durationMs={item?.track.durationMs ?? 0}
                size={half}
                onPress={() => ns.ending || forward()}
              />
              <BigButton
                icon="replay"
                title="Restart"
                bg={colors.cardAlt}
                size={half}
                disabled={!item}
                onPress={once(restart)}
              />
            </View>
          </View>
        </View>

        <View
          style={{
            backgroundColor: colors.card,
            borderRadius: 14,
            paddingVertical: small ? 8 : 15,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: colors.muted, fontSize: 16, fontWeight: '600' }}>
            <Text style={{ color: adding ? colors.ok : colors.muted }}>
              {adding} song{adding === 1 ? '' : 's'} added
            </Text>
            , {skipped} skipped
          </Text>
        </View>
        <Button
          kind={item ? 'ghost' : 'primary'}
          color={item ? colors.accent : undefined}
          title={
            ns.ending
              ? adding
                ? 'Adding…'
                : 'Ending…'
              : adding
                ? `End & add ${adding} song${adding === 1 ? '' : 's'}`
                : 'End without adding songs'
          }
          disabled={ns.ending}
          style={{ borderWidth: 1.5, borderColor: colors.accent, borderRadius: 14, paddingVertical: small ? 9 : 16 }}
          onPress={() => void end()}
        />
      </View>
    </View>
  );
}
