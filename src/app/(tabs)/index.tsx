import { router } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FormScroll } from '../../components/Keyboard';
import { RenameSheet } from '../../components/RenameSheet';
import { Sheet, SheetAction } from '../../components/Sheet';
import { Button, colors, confirm, Field, Loading, styles } from '../../components/ui';
import { AvoidSongs } from '../../components/AvoidSongs';
import { SameSetupSheet } from '../../components/SameSetupSheet';
import { RecentSongs } from '../../components/RecentSongs';
import { UndoBar } from '../../components/UndoBar';
import { SourceChips, sourceGroups } from '../../components/SourcePicker';
import { targetName } from '../../lib/rules';
import * as P from '../../engine/party';
import type { GeneratorSource, PartyState, RecentPreference } from '../../engine/types';
import { useData } from '../../state/data';
import { useParty } from '../../state/party';
import { PlanTimeInput } from '../../components/PlanTime';
import { formatDay, formatLong } from '../../lib/format';

type Tab = 'parties' | 'plans';

/**
 * Parties and plans: the last opened one on top (with Continue), then a switch between the list
 * of parties and the list of plans, a search once a list is long, and + for a new one.
 * Tap an entry to open it; long-press for more.
 */
export default function PartiesScreen() {
  const party = useParty();
  const data = useData();
  const [tab, setTab] = useState<Tab | null>(null);
  const [query, setQuery] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [name, setName] = useState('');
  const [source, setSource] = useState<GeneratorSource | null>(null);
  const [recent, setRecent] = useState<RecentPreference | null>(null);
  const [avoid, setAvoid] = useState<string[] | null>(null);
  const [planMs, setPlanMs] = useState(90 * 60_000);
  const [menu, setMenu] = useState<PartyState | null>(null);
  /** The party or plan whose setup a new one gets. */
  const [copying, setCopying] = useState<PartyState | null>(null);
  const [renaming, setRenaming] = useState<PartyState | null>(null);

  if (!party.loaded || !data.loaded) return <Loading />;

  const sourceName = (s: GeneratorSource | null) => (!s ? 'Manual only' : targetName(data, s));
  const current = party.parties.find((p) => p.id === party.party.id);
  // The list shown: the one you picked, else the kind of the last opened one.
  const shownTab: Tab = tab ?? (current && P.isPlan(current) ? 'plans' : 'parties');
  const ofTab = (t: Tab) => party.parties.filter((p) => P.isPlan(p) === (t === 'plans'));
  const counts = { parties: ofTab('parties').length, plans: ofTab('plans').length };
  const q = query.trim().toLowerCase();
  const list = ofTab(shownTab).filter((p) => !q || p.name.toLowerCase().includes(q));
  const plans = shownTab === 'plans';

  const meta = (p: PartyState) => {
    if (P.isPlan(p))
      return `Plan · ${formatLong(P.totalMs(p))} · ${p.manual.length + p.auto.length} songs · ${sourceName(p.source)}`;
    if (p.id === current?.id) {
      const played = p.manual.filter(P.wasPlayed).length;
      const queued = p.manual.length - 1 - P.currentIndex(p);
      return `${played} played · ${queued} manual queued · ${sourceName(p.source)}`;
    }
    const n = p.manual.filter(P.wasPlayed).length || p.manual.length + p.auto.length;
    return `${n} song${n === 1 ? '' : 's'} · ${sourceName(p.source)}`;
  };
  const saved = (p: PartyState) =>
    p.savedUrl !== undefined && p.savedUrl !== null ? (
      <Text style={{ color: colors.ok, fontWeight: '600' }}> · Saved to Spotify</Text>
    ) : null;

  const open = (p: PartyState) => {
    if (p.id !== party.party.id) party.openParty(p.id);
    router.push('/party');
  };
  /** Runs an action that makes a new party or plan, and opens it (it fills while it shows). */
  const startNew = (make: Promise<void>) => {
    setMenu(null);
    router.push('/party');
    void make;
  };

  const openNew = () => {
    const d = new Date();
    const day = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    setName(`${plans ? 'Plan' : 'Party'} ${day}`);
    // The source of the latest party, if it still exists; else the first structure or mix (A to Z).
    const options = sourceGroups(data).flatMap((g) => g.items.map((i) => i.source));
    const last = party.parties.find((p) => p.source)?.source;
    const fallback = options.find((o) => o.kind === 'structure') ?? options.find((o) => o.kind === 'ruleset');
    setSource(options.find((o) => last && o.kind === last.kind && o.id === last.id) ?? fallback ?? null);
    setRecent(null);
    setAvoid(null);
    setNewOpen(true);
  };

  const remove = async (p: PartyState) => {
    setMenu(null);
    if (
      await confirm(
        P.isPlan(p) ? 'Delete plan' : 'Delete party',
        `Delete "${p.name}" from this device? A playlist saved to Spotify stays there.`,
        'Delete',
      )
    )
      party.deleteParty(p.id);
  };

  // The last opened one is in its list too, marked "At the top" with the banner's colour.
  const row = (p: PartyState) => (
    <Pressable
      key={p.id}
      onPress={() => open(p)}
      onLongPress={() => setMenu(p)}
      delayLongPress={350}
      style={({ pressed }) => [
        styles.card,
        { gap: 2, opacity: pressed ? 0.75 : 1 },
        p.id === current?.id && { borderLeftWidth: 3, borderLeftColor: colors.accent },
      ]}
    >
      <View style={styles.row}>
        <Text numberOfLines={1} style={[styles.text, { flex: 1, fontWeight: '700' }]}>
          {p.name}
        </Text>
        {p.id === party.otherPlaying?.id ? (
          <Text style={{ color: colors.ok, fontSize: 12, fontWeight: '700' }}>▶ Playing</Text>
        ) : null}
        {p.id === current?.id ? (
          <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '700' }}>▲ At the top</Text>
        ) : null}
        <Text style={styles.muted}>{formatDay(p.updatedAt ?? p.createdAt)}</Text>
      </View>
      <Text style={styles.muted}>
        {meta(p)}
        {saved(p)}
      </Text>
    </Pressable>
  );

  const menuPlan = menu ? P.isPlan(menu) : false;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FormScroll style={styles.screen} contentContainerStyle={[styles.content, { paddingBottom: 100 }]}>
        {current ? (
          <Pressable
            onLongPress={() => setMenu(current)}
            delayLongPress={350}
            style={[styles.card, { borderWidth: 1, borderColor: colors.setupBorder }]}
          >
            <View style={styles.row}>
              <View
                style={{
                  backgroundColor: P.isPlan(current) ? colors.auto : colors.accent,
                  borderRadius: 6,
                  paddingHorizontal: 6,
                  paddingVertical: 1,
                }}
              >
                <Text style={{ color: colors.accentText, fontSize: 10, fontWeight: '800', letterSpacing: 0.5 }}>
                  {P.isPlan(current) ? 'PLAN' : party.isLive ? 'LIVE' : 'PARTY'}
                </Text>
              </View>
              <Text numberOfLines={1} style={[styles.text, { flex: 1, fontWeight: '700', fontSize: 16 }]}>
                {current.name}
              </Text>
              <Text style={styles.muted}>{formatDay(current.updatedAt)}</Text>
            </View>
            <Text style={styles.muted}>
              {meta(current)}
              {saved(current)}
            </Text>
            <View style={[styles.row, { gap: 8 }]}>
              <Button title="Continue" style={{ flex: 1 }} onPress={() => router.push('/party')} />
              <Button kind="secondary" title="⋯" onPress={() => setMenu(current)} />
            </View>
          </Pressable>
        ) : null}

        <View style={{ flexDirection: 'row', gap: 6 }}>
          {(['parties', 'plans'] as Tab[]).map((t) => (
            <Pressable
              key={t}
              onPress={() => {
                setTab(t);
                setQuery('');
              }}
              style={({ pressed }) => ({
                flex: 1,
                alignItems: 'center',
                paddingVertical: 10,
                borderRadius: 12,
                backgroundColor: t === shownTab ? colors.accent : colors.cardAlt,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text
                style={{ color: t === shownTab ? colors.accentText : colors.text, fontWeight: '700', fontSize: 14 }}
              >
                {t === 'parties' ? 'Parties' : 'Plans'} <Text style={{ opacity: 0.65 }}>{counts[t]}</Text>
              </Text>
            </Pressable>
          ))}
        </View>
        {counts[shownTab] >= 6 ? (
          <Field value={query} onChangeText={setQuery} placeholder={`Search ${shownTab}`} autoCorrect={false} />
        ) : null}
        <Text style={styles.muted}>
          {plans
            ? 'A plan is a list you build ahead of time and can save to Spotify. Tap a plan to open it; long-press for more.'
            : 'Tap a party to open it; long-press for more.'}
        </Text>
        {counts[shownTab] === 0 ? (
          <Text style={styles.muted}>{plans ? 'No plans yet.' : 'No parties yet.'} Tap + to create one.</Text>
        ) : list.length === 0 ? (
          <Text style={styles.muted}>Nothing matches "{query}".</Text>
        ) : (
          list.map(row)
        )}
      </FormScroll>

      <Pressable
        accessibilityLabel={plans ? 'New plan' : 'New party'}
        onPress={openNew}
        style={({ pressed }) => ({
          position: 'absolute',
          right: 20,
          bottom: 20,
          width: 58,
          height: 58,
          borderRadius: 29,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.accent,
          opacity: pressed ? 0.8 : 1,
          elevation: 4,
        })}
      >
        <Text style={{ color: colors.accentText, fontSize: 30, fontWeight: '700', marginTop: -2 }}>+</Text>
      </Pressable>

      {/* Above the + button. */}
      <UndoBar bottom={78} />

      {/* Long-press menu of a party or plan */}
      <Sheet visible={!!menu} onClose={() => setMenu(null)}>
        {menu ? (
          <>
            <Text style={[styles.title, { fontSize: 18 }]}>{menu.name}</Text>
            <SheetAction
              icon="↗"
              label="Open"
              detail={menuPlan ? 'Edit the list or listen through it' : 'See the songs of this party'}
              onPress={() => {
                setMenu(null);
                open(menu);
              }}
            />
            <SheetAction
              icon="✎"
              label="Rename"
              onPress={() => {
                setMenu(null);
                setRenaming(menu);
              }}
            />
            {menuPlan ? (
              <>
                <SheetAction
                  icon="▶"
                  color={colors.accent}
                  label="Start as live party"
                  detail="Play it now: a new live party with the same songs. The plan stays as it is."
                  onPress={() => {
                    const id = menu.id;
                    if (id !== party.party.id) party.openParty(id);
                    startNew(party.startPlanAsLive());
                  }}
                />
                <SheetAction
                  icon="⟳"
                  label="New plan, same setup"
                  detail="Same structure, backup and play time, new songs. You choose whose songs to avoid."
                  onPress={() => {
                    setMenu(null);
                    setCopying(menu);
                  }}
                />
                <SheetAction
                  icon="⧉"
                  label="New plan, same setup and songs"
                  detail={`A copy of the whole list (${menu.manual.length + menu.auto.length} songs) to change`}
                  onPress={() => startNew(party.copyPlan(menu.id))}
                />
              </>
            ) : (
              <>
                <SheetAction
                  icon="⟳"
                  label="New party, same setup"
                  detail="Same structure and backup, new songs. You choose whose songs to avoid."
                  onPress={() => {
                    setMenu(null);
                    setCopying(menu);
                  }}
                />
                <SheetAction
                  icon="⧉"
                  label="New party, same setup and songs"
                  detail="The same list as a new party: same setup, same manual and auto songs"
                  onPress={() => startNew(party.playAgain(menu.id))}
                />
                <SheetAction
                  icon="☰"
                  label="Use as new plan"
                  detail="The same list as a new plan, to edit and save to Spotify"
                  onPress={() => startNew(party.useAsPlan(menu.id))}
                />
              </>
            )}
            <SheetAction
              icon="✕"
              color={colors.danger}
              label="Delete"
              detail="Removes it from this device. A playlist saved to Spotify stays there."
              onPress={() => void remove(menu)}
            />
          </>
        ) : null}
      </Sheet>

      <RenameSheet
        visible={!!renaming}
        title={renaming && P.isPlan(renaming) ? 'Rename plan' : 'Rename party'}
        name={renaming?.name ?? ''}
        onSave={(n) => renaming && party.renameParty(renaming.id, n)}
        onClose={() => setRenaming(null)}
      />

      {copying ? (
        <SameSetupSheet
          key={copying.id}
          from={copying}
          onClose={() => setCopying(null)}
          onCreate={(n, avoidIds) => {
            setCopying(null);
            startNew(party.reuseSetup(copying.id, n, avoidIds));
          }}
        />
      ) : null}

      {/* New party or plan: which one comes from the list shown */}
      <Sheet visible={newOpen} onClose={() => setNewOpen(false)}>
        <>
          <Text style={[styles.title, { fontSize: 18 }]}>{plans ? 'New plan' : 'New party'}</Text>
          <Field
            style={{ marginTop: 12 }}
            placeholder={plans ? 'Plan name' : 'Party name'}
            value={name}
            onChangeText={setName}
          />
          {plans ? (
            <>
              <Text style={[styles.muted, { marginTop: 6 }]}>
                Build the list now, edit it, and save the whole list to Spotify for later. Nothing plays.
              </Text>
              <Text style={[styles.sectionTitle, { marginTop: 14 }]}>Fill up to a play time of</Text>
              <View style={{ marginTop: 6 }}>
                <PlanTimeInput live value={planMs} onChange={setPlanMs} />
              </View>
            </>
          ) : null}
          <Text style={[styles.sectionTitle, { marginTop: 14 }]}>Auto songs from</Text>
          <SourceChips data={data} value={source} onChange={setSource} />
          {source ? <RecentSongs source={source} value={recent} onChange={setRecent} /> : null}
          {source ? <AvoidSongs source={source} value={avoid} onChange={setAvoid} /> : null}
          <SheetAction
            icon="⛑"
            color={colors.backup}
            label={
              data.settings.backupPlaylistId
                ? `Backup: ${data.playlistName(data.settings.backupPlaylistId)}`
                : 'No backup playlist'
            }
            detail="Change it in Settings"
            onPress={() => {
              setNewOpen(false);
              router.push('/settings');
            }}
          />
          <Button
            title={plans ? 'Create plan' : 'Start party'}
            style={{ marginTop: 14 }}
            disabled={!name.trim()}
            onPress={async () => {
              setNewOpen(false);
              // Open the party right away; it shows a progress card while the songs are picked.
              const filling = party.createParty(
                name.trim(),
                source,
                plans ? planMs : null,
                source ? recent : null,
                source && avoid?.length ? avoid : null,
              );
              router.push('/party');
              await filling;
            }}
          />
        </>
      </Sheet>
    </View>
  );
}
