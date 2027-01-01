import { router } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import * as P from '../engine/party';
import { noDevice } from '../lib/errors';
import { formatMs } from '../lib/format';
import { targetName } from '../lib/rules';
import { useData } from '../state/data';
import { useParty } from '../state/party';
import { BpmPrefix } from './Bpm';
import { Sheet, SheetAction } from './Sheet';
import { TagChips } from './SongTags';
import { TempoPanel } from './TempoPanel';
import { Banner, Button, colors, styles } from './ui';

/**
 * The menu of one song of the open party or plan, the same wherever that song is shown. tag: "Choose
 * from the mix…" opens with this tag as its filter.
 */
export function SongMenu({ itemKey, onClose, tag }: { itemKey: string | null; onClose: () => void; tag?: string }) {
  const party = useParty();
  const data = useData();
  const s = party.party;
  const plan = P.isPlan(s);
  const pb = party.playback;
  /** "More actions…" in the tempo panel: the song whose menu is shown instead of the panel. */
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  // Closed or opened for another song: the next one starts with the tempo panel again.
  if (actionsFor && actionsFor !== itemKey) setActionsFor(null);

  const rulesetName = (id?: string) => data.rulesets.find((r) => r.id === id)?.name ?? 'Deleted mix';
  const sheetItem = itemKey ? ([...s.manual, ...s.auto].find((i) => i.key === itemKey) ?? null) : null;
  const sheetInAuto = !!sheetItem && s.auto.some((i) => i.key === sheetItem.key);
  /** A manual song spread among the auto songs. */
  const sheetIsSpread = sheetInAuto && P.isSpread(sheetItem!);
  const sheetIsAuto = sheetInAuto && !sheetIsSpread;
  // The song playing now (or being listened to in a plan) opens straight into the tempo panel;
  // in a plan, "More actions…" shows its song menu instead.
  const sheetIsCurrent =
    !!sheetItem &&
    actionsFor !== sheetItem.key &&
    (sheetItem.key === s.currentKey || (plan && sheetItem.key === party.previewKey));

  return (
    <Sheet
      visible={!!sheetItem}
      onClose={() => {
        onClose();
      }}
    >
      {sheetItem ? (
        <>
          {/* The song that's playing: its menu is the tempo panel. Any other song: no tempo
                part, because you can't tap or confirm a song you don't hear. */}
          {/* ▶ From 25% is in this sheet, which covers the message on the screen. */}
          {sheetIsCurrent && plan && party.error ? (
            <View style={{ marginBottom: 10 }}>
              <Banner
                text={party.error === noDevice() ? noDevice('tap ▶ From 25%') : party.error}
                color={colors.danger}
                onClose={party.clearError}
              />
            </View>
          ) : null}
          {sheetIsCurrent ? (
            <TempoPanel
              key={sheetItem.key}
              plain
              track={sheetItem.track}
              playing={!!pb?.isPlaying && pb.trackUri === sheetItem.track.uri}
              onPlayFrom25={plan ? () => void party.previewPlay(sheetItem.key, 0.25) : undefined}
              onDone={() => onClose()}
              onCancel={() => onClose()}
              footer={
                plan ? (
                  <Button kind="ghost" title="More actions…" onPress={() => setActionsFor(sheetItem.key)} />
                ) : undefined
              }
            />
          ) : (
            <>
              <Text style={[styles.title, { fontSize: 18 }]} numberOfLines={2}>
                {sheetItem.track.name}
              </Text>
              <Text style={styles.muted}>
                <BpmPrefix track={sheetItem.track} />
                {sheetItem.track.artists.join(', ')} · {formatMs(sheetItem.track.durationMs)}
              </Text>
              <View style={{ marginTop: 10 }}>
                <TagChips tracks={[sheetItem.track]} />
              </View>
              {sheetIsSpread ? (
                <Text
                  style={[
                    styles.muted,
                    { backgroundColor: colors.subtle, padding: 10, borderRadius: 10, marginTop: 10 },
                  ]}
                >
                  A manual song spread among the auto songs. It keeps its place when auto songs change.
                </Text>
              ) : null}
              {sheetIsAuto ? (
                <Text
                  style={[
                    styles.muted,
                    { backgroundColor: colors.subtle, padding: 10, borderRadius: 10, marginTop: 10 },
                  ]}
                >
                  {sheetItem.source === 'backup'
                    ? 'From the backup playlist, because the mix playlists ran out.'
                    : sheetItem.source === 'repeat'
                      ? 'A repeat: every playlist for this slot is used up.'
                      : `Picked by mix "${rulesetName(sheetItem.rulesetId)}"${
                          sheetItem.via?.kind === 'structure'
                            ? `, a step of structure "${targetName(data, sheetItem.via)}" in the blend`
                            : ''
                        }. Replace keeps this mix.`}
                  {sheetItem.playedBefore ? ' It is a song from a party to avoid, because no others were left.' : ''}
                </Text>
              ) : null}
              <View style={{ marginTop: 6 }}>
                {sheetIsSpread ||
                (!sheetInAuto &&
                  !P.isLocked(s, sheetItem.key) &&
                  sheetItem.key !== s.currentKey &&
                  s.auto.length > 0) ? (
                  <SheetAction
                    icon="↕"
                    color={colors.manual}
                    label="Choose the spot"
                    detail="You choose its place among the auto songs."
                    onPress={() => {
                      onClose();
                      router.push(`/choose-spot?key=${encodeURIComponent(sheetItem.key)}`);
                    }}
                  />
                ) : null}
                {sheetIsSpread ? (
                  <>
                    <SheetAction
                      icon="⤒"
                      color={colors.manual}
                      label="Move back to manual list"
                      detail="Goes to the end of the manual list. Its place here closes."
                      onPress={() => {
                        party.keepAuto(sheetItem.key);
                        onClose();
                      }}
                    />
                  </>
                ) : null}
                {!sheetInAuto &&
                !P.isLocked(s, sheetItem.key) &&
                sheetItem.key !== s.currentKey &&
                s.auto.length > 0 ? (
                  <SheetAction
                    icon="⇅"
                    color={colors.auto}
                    label="Spread"
                    detail="Moves it to a random spot among the auto songs (not the next 2). ⤒ brings it back."
                    onPress={() => {
                      party.spreadManual(sheetItem.key);
                      onClose();
                    }}
                  />
                ) : null}
                {sheetIsAuto ? (
                  <>
                    <SheetAction
                      icon="⤒"
                      color={colors.manual}
                      label="Move to manual"
                      detail="Goes to the end of the manual list. A new song from the same mix takes its place here."
                      onPress={() => {
                        party.keepAuto(sheetItem.key);
                        onClose();
                      }}
                    />
                    <SheetAction
                      icon="⇄"
                      color={colors.auto}
                      label="Replace this song"
                      detail="Removes it and picks another from the same mix, same position."
                      onPress={() => {
                        party.replaceAuto(sheetItem.key);
                        onClose();
                      }}
                    />
                    <SheetAction
                      icon="☰"
                      color={colors.auto}
                      label="Choose from the mix…"
                      detail="You pick the song for this spot."
                      onPress={() => {
                        onClose();
                        router.push(
                          `/choose-song?key=${encodeURIComponent(sheetItem.key)}${tag ? `&tag=${encodeURIComponent(tag)}` : ''}`,
                        );
                      }}
                    />
                    <SheetAction
                      icon="↻"
                      color={colors.auto}
                      label="Regenerate from here"
                      detail="Replaces this song and every auto song after it."
                      onPress={() => {
                        party.regenerateFrom(sheetItem.key);
                        onClose();
                      }}
                    />
                  </>
                ) : null}
                {plan ? (
                  <>
                    <SheetAction
                      icon="▶"
                      color={colors.auto}
                      label="Listen from here"
                      detail="Plays this song, then goes on down the plan. The plan doesn't change."
                      onPress={() => {
                        party.previewPlay(sheetItem.key);
                        onClose();
                      }}
                    />
                    <SheetAction
                      icon="▶"
                      color={colors.auto}
                      label="Listen from 25 %"
                      detail="Starts a quarter into the song, to check it quickly."
                      onPress={() => {
                        party.previewPlay(sheetItem.key, 0.25);
                        onClose();
                      }}
                    />
                  </>
                ) : null}
                {!plan && !P.isLocked(s, sheetItem.key) ? (
                  <SheetAction
                    icon="▶"
                    color={colors.muted}
                    label="Play now"
                    detail="Jumps here. Songs skipped over stay in the list."
                    onPress={() => {
                      party.playNow(sheetItem.key);
                      onClose();
                    }}
                  />
                ) : null}
                {sheetIsSpread ? (
                  <SheetAction
                    icon="✕"
                    color={colors.danger}
                    label="Remove"
                    detail="Removes the song and its place. Nothing takes its place."
                    onPress={() => {
                      party.replaceAuto(sheetItem.key);
                      onClose();
                    }}
                  />
                ) : !sheetIsAuto && !P.isLocked(s, sheetItem.key) ? (
                  <SheetAction
                    icon="✕"
                    color={colors.danger}
                    label="Remove"
                    onPress={() => {
                      party.removeManual(sheetItem.key);
                      onClose();
                    }}
                  />
                ) : null}
              </View>
              <Button
                kind="secondary"
                title="Cancel"
                style={{ marginTop: 14 }}
                onPress={() => {
                  onClose();
                }}
              />
            </>
          )}
        </>
      ) : null}
    </Sheet>
  );
}
