import React, { useMemo, useRef, useState } from 'react';
import { Text, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { bpmAxis, lengthOf, nearestSpot, smoothed, timeTicks, type Spot } from '../engine/overview';
import { formatHm } from '../lib/rules';
import { colors } from '../theme';

/** Room for the bpm numbers left of the tempo chart. */
const LEFT = 32;
/** Chart lines. */
const GRID = colors.divider;

/** What a chart needs to let the user choose a song. */
export interface Choosing {
  /** All songs, for the time axis. */
  spots: Spot[];
  selected: string | null;
  onSelect: (key: string) => void;
  /** The finger slides along a chart (true) or left it: the page must not scroll meanwhile. */
  onSlide: (on: boolean) => void;
}

/**
 * A surface on which a tap, or sliding sideways, selects the nearest of `songs`. However narrow the
 * bars are, every song can be reached. Moving up or down still scrolls the page.
 */
function useSongTouch({ spots, selected, onSelect, onSlide, songs }: Choosing & { songs: Spot[] }) {
  const [width, setWidth] = useState(0);
  const touch = useRef({ x: 0, pageX: 0, pageY: 0, sliding: false, moved: false });
  const total = lengthOf(spots);
  const pick = (x: number) => {
    if (width <= 0) return;
    const key = nearestSpot(songs, (Math.min(Math.max(x, 0), width) / width) * total)?.item.key;
    if (key && key !== selected) onSelect(key);
  };
  const step = (by: number) => {
    const i = songs.findIndex((s) => s.item.key === selected);
    const next = i < 0 ? songs[0] : songs[i + by];
    if (next) onSelect(next.item.key);
  };
  const end = () => {
    if (touch.current.sliding) onSlide(false);
    touch.current.sliding = false;
  };
  const handlers = {
    accessible: true,
    accessibilityRole: 'adjustable' as const,
    accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
    onAccessibilityAction: (e: { nativeEvent: { actionName: string } }) =>
      step(e.nativeEvent.actionName === 'increment' ? 1 : -1),
    onLayout: (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width),
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    // The page takes the touch over to scroll, unless it slides along the chart.
    onResponderTerminationRequest: () => !touch.current.sliding,
    onResponderGrant: (e: GestureResponderEvent) => {
      const { locationX, pageX, pageY } = e.nativeEvent;
      touch.current = { x: locationX, pageX, pageY, sliding: false, moved: false };
    },
    onResponderMove: (e: GestureResponderEvent) => {
      const t = touch.current;
      const dx = e.nativeEvent.pageX - t.pageX;
      const dy = e.nativeEvent.pageY - t.pageY;
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) t.moved = true;
      if (!t.sliding && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        t.sliding = true;
        onSlide(true);
      }
      if (t.sliding) pick(t.x + dx);
    },
    onResponderRelease: () => {
      if (!touch.current.moved) pick(touch.current.x);
      end();
    },
    onResponderTerminate: end,
  };
  return { width, handlers };
}

/** For the browser only: phones don't know these values. */
const touchable = { cursor: 'pointer', userSelect: 'none', touchAction: 'pan-y' } as object;

const placed = (s: Spot, total: number, width: number) => {
  const left = (s.startMs / total) * width;
  // A hair's breadth between songs, as long as there is room for it.
  const w = ((s.endMs - s.startMs) / total) * width;
  return { left, width: Math.max(2, w > 5 ? w - 1.5 : w > 3 ? w - 0.75 : w) };
};

/** The column behind (or in front of) the selected song. */
function SelectedColumn({ spot, total, width }: { spot?: Spot; total: number; width: number }) {
  if (!spot || width <= 0 || total <= 0) return null;
  const at = placed(spot, total, width);
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: at.left - 1.5,
        width: at.width + 3,
        borderRadius: 3,
        backgroundColor: colors.text + '30',
        borderWidth: 1,
        borderColor: colors.text + '66',
      }}
    />
  );
}

/** 0:00, 0:30, … and the end, below a chart. */
export function TimeAxis({ total, left = 0 }: { total: number; left?: number }) {
  const ticks = timeTicks(total);
  return (
    <View style={{ height: 16, marginLeft: left }}>
      {ticks.map((t, i) => {
        const lastOne = i === ticks.length - 1 && i > 0;
        return (
          <Text
            key={i}
            style={[
              { position: 'absolute', top: 2, width: 44, fontSize: 11, color: colors.muted },
              i === 0
                ? { left: 0 }
                : lastOne
                  ? { right: 0, textAlign: 'right' }
                  : { left: `${(t / total) * 100}%`, marginLeft: -22, textAlign: 'center' },
            ]}
          >
            {formatHm(t)}
          </Text>
        );
      })}
    </View>
  );
}

const HEIGHT = 190;
const BAR = 7;

/** Bars and the average line; drawn again only when the songs or tempos change, not while sliding. */
const TempoBars = React.memo(function TempoBars({
  spots,
  values,
  confirmed,
  byHand,
  width,
}: {
  spots: Spot[];
  values: (number | null)[];
  confirmed: boolean[];
  byHand: boolean[];
  width: number;
}) {
  const total = lengthOf(spots);
  const axis = bpmAxis(values.filter((v): v is number => v !== null));
  const y = (bpm: number) => (1 - (bpm - axis.min) / (axis.max - axis.min)) * HEIGHT;
  const line = smoothed(values).flatMap((v, i) =>
    v === null ? [] : [{ x: ((spots[i].startMs + spots[i].endMs) / 2 / (total || 1)) * width, y: y(v) }],
  );
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
      {width > 0 && total > 0
        ? line.slice(1).map((b, i) => {
            const a = line[i];
            const len = Math.hypot(b.x - a.x, b.y - a.y);
            return (
              <View
                key={i}
                style={{
                  position: 'absolute',
                  left: (a.x + b.x) / 2 - len / 2,
                  top: (a.y + b.y) / 2 - 1,
                  width: len + 0.5,
                  height: 2,
                  backgroundColor: colors.muted,
                  opacity: 0.75,
                  transform: [{ rotate: `${Math.atan2(b.y - a.y, b.x - a.x)}rad` }],
                }}
              />
            );
          })
        : null}
      {width > 0 && total > 0
        ? spots.map((s, i) => {
            const v = values[i];
            if (v === null) return null;
            const color = byHand[i] ? colors.manual : colors.auto;
            return (
              <View
                key={s.item.key}
                style={{
                  position: 'absolute',
                  ...placed(s, total, width),
                  top: y(v) - BAR / 2,
                  height: BAR,
                  borderRadius: 2,
                  borderWidth: 1.5,
                  borderColor: color,
                  backgroundColor: confirmed[i] ? color : colors.card,
                }}
              />
            );
          })
        : null}
    </View>
  );
});

/** Bpm over play time: a short bar per song, as wide as the song is long. */
export function TempoChart({
  values,
  confirmed,
  byHand,
  ...choosing
}: Choosing & { values: (number | null)[]; confirmed: boolean[]; byHand: boolean[] }) {
  const { spots, selected } = choosing;
  const songs = useMemo(() => spots.filter((_, i) => values[i] !== null), [spots, values]);
  const { width, handlers } = useSongTouch({ ...choosing, songs });
  const axis = bpmAxis(values.filter((v): v is number => v !== null));
  const total = lengthOf(spots);
  const now = values[spots.findIndex((s) => s.item.key === selected)];
  return (
    <View>
      <View style={{ flexDirection: 'row', paddingTop: 6 }}>
        <View pointerEvents="none" style={{ width: LEFT, height: HEIGHT }}>
          {axis.ticks.map((t) => (
            <Text
              key={t}
              style={{
                position: 'absolute',
                right: 6,
                top: (1 - (t - axis.min) / (axis.max - axis.min)) * HEIGHT - 7,
                fontSize: 11,
                lineHeight: 14,
                color: colors.muted,
              }}
            >
              {t}
            </Text>
          ))}
        </View>
        <View
          testID="tempo-chart"
          accessibilityLabel="Tempo of the songs over the play time"
          accessibilityValue={{ text: now ? `${now} bpm` : 'No song selected' }}
          {...handlers}
          style={[{ flex: 1, height: HEIGHT }, touchable]}
        >
          {axis.ticks.map((t) => (
            <View
              key={t}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: (1 - (t - axis.min) / (axis.max - axis.min)) * HEIGHT,
                height: 1,
                backgroundColor: GRID,
              }}
            />
          ))}
          <SelectedColumn spot={spots.find((s) => s.item.key === selected)} total={total} width={width} />
          <TempoBars spots={spots} values={values} confirmed={confirmed} byHand={byHand} width={width} />
        </View>
      </View>
      <TimeAxis total={total} left={LEFT} />
    </View>
  );
}

const Blocks = React.memo(function Blocks({
  songs,
  total,
  width,
  color,
}: {
  songs: Spot[];
  total: number;
  width: number;
  color: string;
}) {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 3, left: 0, right: 0, bottom: 3 }}>
      {width > 0 && total > 0
        ? songs.map((s) => (
            <View
              key={s.item.key}
              style={{
                position: 'absolute',
                ...placed(s, total, width),
                top: 0,
                bottom: 0,
                borderRadius: 2,
                backgroundColor: color,
              }}
            />
          ))
        : null}
    </View>
  );
});

/** One row on the time axis: a block for each of `songs`. */
export function SongRow({
  songs,
  color,
  label,
  height = 24,
  ...choosing
}: Choosing & { songs: Spot[]; color: string; label: string; height?: number }) {
  const { width, handlers } = useSongTouch({ ...choosing, songs });
  const total = lengthOf(choosing.spots);
  return (
    <View
      testID="song-row"
      accessibilityLabel={label}
      accessibilityValue={{ text: `${songs.length} songs` }}
      {...handlers}
      style={[{ flex: 1, height, justifyContent: 'center' }, touchable]}
    >
      <View pointerEvents="none" style={{ height: height - 6, borderRadius: 3, backgroundColor: colors.subtle }} />
      <SelectedColumn spot={choosing.spots.find((s) => s.item.key === choosing.selected)} total={total} width={width} />
      <Blocks songs={songs} total={total} width={width} color={color} />
    </View>
  );
}

/** What the colours in the tempo chart mean. */
export function TempoLegend() {
  const box = (style: object) => (
    <View style={{ width: 14, height: BAR, borderRadius: 2, borderWidth: 1.5, ...style }} />
  );
  const entries: [React.ReactNode, string][] = [
    [box({ borderColor: colors.auto, backgroundColor: colors.auto }), 'auto'],
    [box({ borderColor: colors.manual, backgroundColor: colors.manual }), 'manual'],
    [box({ borderColor: colors.text }), 'not confirmed'],
    [<View key="line" style={{ width: 16, height: 2, backgroundColor: colors.muted }} />, 'average of 5 songs'],
  ];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 }}>
      {entries.map(([sign, name]) => (
        <View key={name} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {sign}
          <Text style={{ color: colors.muted, fontSize: 12 }}>{name}</Text>
        </View>
      ))}
    </View>
  );
}
