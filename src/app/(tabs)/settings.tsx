import { APP_VERSION } from '../../version';
import React, { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { FormScroll } from '../../components/Keyboard';
import { PlaylistPicker } from '../../components/PlaylistPicker';
import { ManageTags } from '../../components/ManageTags';
import { UndoBar } from '../../components/UndoBar';
import { Button, colors, confirm, Field, notify, SectionTitle, styles } from '../../components/ui';
import { openGuide } from '../../guide/openGuide';
import { isValidClientId } from '../../lib/auth';
import { backupFileName, makeTempoFile, parseBackup, parseTempoFile, tempoFileName } from '../../lib/backup';
import { exportAllBpm, exportManualBpm, importAllBpm, importManualBpm } from '../../lib/bpm';
import { pickFile, saveFile } from '../../lib/backupIO';
import { applyNameTemplate, DEFAULT_NAME_TEMPLATE } from '../../lib/format';
import { useAuth } from '../../state/auth';
import { SCREEN_ON_DEFAULT, useData } from '../../state/data';
import { useParty } from '../../state/party';
import { offerUndo } from '../../state/undo';

const songs = (n: number) => `${n} song${n === 1 ? '' : 's'}`;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function SettingsScreen() {
  const data = useData();
  const auth = useAuth();
  const party = useParty();
  const [picking, setPicking] = useState(false);
  const st = data.settings;

  return (
    <View style={styles.screen}>
      <FormScroll contentContainerStyle={styles.content}>
        <SectionTitle>Backup playlist</SectionTitle>
        <View style={styles.card}>
          <Text style={styles.text}>{st.backupPlaylistId ? data.playlistName(st.backupPlaylistId) : 'None'}</Text>
          <Text style={styles.muted}>
            Used when the playlists of a mix have no unused songs left. Songs from it are marked BACKUP. If it runs out
            too, songs repeat and are marked REPEAT.
          </Text>
          <View style={styles.row}>
            <Button small kind="secondary" title="Choose playlist" onPress={() => setPicking(true)} />
            {st.backupPlaylistId ? (
              <Button
                small
                kind="ghost"
                title="Remove"
                onPress={() => data.updateSettings({ backupPlaylistId: null, backupPlaylistName: null })}
              />
            ) : null}
          </View>
        </View>

        <SectionTitle>Auto-generation</SectionTitle>
        <View style={styles.card}>
          <View style={styles.row}>
            <Text style={[styles.text, { flex: 1 }]}>Songs planned ahead</Text>
            <Button
              small
              kind="secondary"
              title="−"
              disabled={st.lookahead <= 5}
              onPress={() => data.updateSettings({ lookahead: st.lookahead - 5 })}
            />
            <Text style={[styles.text, { width: 34, textAlign: 'center' }]}>{st.lookahead}</Text>
            <Button
              small
              kind="secondary"
              title="+"
              disabled={st.lookahead >= 100}
              onPress={() => data.updateSettings({ lookahead: st.lookahead + 5 })}
            />
          </View>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>Artist spacing</Text>
              <Text style={styles.muted}>
                {st.artistSpacing > 1
                  ? `Auto songs by the same artist are at least ${st.artistSpacing} songs apart, as long as the mix has enough other songs.`
                  : 'Off: auto songs may follow each other by the same artist.'}
              </Text>
            </View>
            <Button
              small
              kind="secondary"
              title="−"
              disabled={st.artistSpacing <= 1}
              onPress={() => data.updateSettings({ artistSpacing: st.artistSpacing - 1 })}
            />
            <Text style={[styles.text, { width: 34, textAlign: 'center' }]}>
              {st.artistSpacing > 1 ? st.artistSpacing : 'Off'}
            </Text>
            <Button
              small
              kind="secondary"
              title="+"
              disabled={st.artistSpacing >= 20}
              onPress={() => data.updateSettings({ artistSpacing: st.artistSpacing + 1 })}
            />
          </View>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>Queue next song early</Text>
              <Text style={styles.muted}>
                Puts the next song into Spotify's queue a few seconds after each song starts. Spotify then goes on by
                itself, even if this app is in the background or loses its connection. Strongly recommended.
              </Text>
            </View>
            <Switch
              value={st.prefetchNext}
              onValueChange={(v) => data.updateSettings({ prefetchNext: v })}
              trackColor={{ true: colors.accent, false: colors.border }}
            />
          </View>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>Keep the screen on</Text>
              <Text style={styles.muted}>
                While a party plays. Off saves battery; the Android app goes on with the screen off. In a browser, leave
                it on: the page stops working when the screen turns off.
              </Text>
            </View>
            <Switch
              value={st.keepScreenOn ?? SCREEN_ON_DEFAULT}
              onValueChange={(v) => data.updateSettings({ keepScreenOn: v })}
              trackColor={{ true: colors.accent, false: colors.border }}
            />
          </View>
        </View>

        <SectionTitle>Saving to Spotify</SectionTitle>
        <View style={styles.card}>
          <Text style={styles.text}>Playlist name</Text>
          <Field
            value={st.nameTemplate ?? DEFAULT_NAME_TEMPLATE}
            onChangeText={(v) => data.updateSettings({ nameTemplate: v })}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Text style={styles.muted}>
            {'{date}'} is the day you save, {'{isodate}'} the same as 2026-12-14, {'{name}'} the party's name. You can
            still change the name when saving.
          </Text>
          <Text style={styles.muted}>Example: {applyNameTemplate(st.nameTemplate, 'Party')}</Text>
        </View>

        <SectionTitle>Party list</SectionTitle>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>Song details</Text>
              <Text style={styles.muted}>
                Detailed adds an extra line under auto songs with mix, playlist and song tags
              </Text>
            </View>
            <Button
              small
              kind={st.songDetails === 'detailed' ? 'secondary' : 'primary'}
              title="Compact"
              onPress={() => data.updateSettings({ songDetails: 'compact' })}
            />
            <Button
              small
              kind={st.songDetails === 'detailed' ? 'primary' : 'secondary'}
              title="Detailed"
              onPress={() => data.updateSettings({ songDetails: 'detailed' })}
            />
          </View>
          {st.songDetails === 'detailed' ? (
            <>
              {(
                [
                  ['detailPlaylist', 'Playlist'],
                  ['detailBpmFilter', 'Mix filters (bpm, tags)'],
                  ['detailTags', 'Song tags'],
                ] as const
              ).map(([key, label]) => (
                <View key={key} style={styles.row}>
                  <Text style={[styles.text, { flex: 1 }]}>Show {label.toLowerCase()}</Text>
                  <Switch
                    value={key === 'detailBpmFilter' ? st[key] === true : st[key] !== false}
                    onValueChange={(v) => data.updateSettings({ [key]: v })}
                    trackColor={{ true: colors.accent, false: colors.border }}
                  />
                </View>
              ))}
            </>
          ) : null}
        </View>

        <SectionTitle>Song tags</SectionTitle>
        <View style={styles.card}>
          <ManageTags header={false} />
        </View>

        <SectionTitle>Song tempo</SectionTitle>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>Try to get song BPM from online sources</Text>
            </View>
            <Switch
              value={st.showBpm !== false}
              onValueChange={(v) => data.updateSettings({ showBpm: v })}
              trackColor={{ true: colors.accent, false: colors.border }}
            />
          </View>
        </View>

        <SectionTitle>Backup</SectionTitle>
        <View style={styles.card}>
          <Text style={styles.muted}>
            Export saves everything as one JSON file: settings, mixes, structures, blends, song tags, all parties and
            plans, all song tempos, the songs you skipped in Find new songs, and your answers in Duplicate songs. Import
            replaces the settings, mixes, structures, blends and song tags on this device. Everything else in the file
            is added: a party that is on both keeps its newer version, and tempos you set, tapped or confirmed and
            answers you gave here are kept.
          </Text>
          <View style={styles.row}>
            <Button
              kind="secondary"
              title="Export setup"
              style={{ flex: 1 }}
              onPress={async () => {
                try {
                  const b = { ...data.exportBackup(), parties: party.parties, tempos: await exportAllBpm() };
                  await saveFile(backupFileName(), JSON.stringify(b, null, 2));
                } catch (e) {
                  notify('Export failed', e instanceof Error ? e.message : String(e));
                }
              }}
            />
            <Button
              kind="secondary"
              title="Import setup"
              style={{ flex: 1 }}
              onPress={async () => {
                try {
                  const text = await pickFile();
                  if (text == null) return;
                  const b = parseBackup(text);
                  const switchId = !!b.clientId && b.clientId !== auth.clientId && isValidClientId(b.clientId);
                  const summary = `${count(b.rulesets.length, 'mix', 'mixes')}, ${count(b.structures.length, 'structure')}, ${count(b.blends?.length ?? 0, 'blend')} ${b.songTags ? 'and song tags' : '(no song tags in the file: your song tags stay as they are)'}`;
                  const nParties = b.parties?.length ?? 0;
                  const nTempos = Object.keys(b.tempos ?? {}).length;
                  const extra =
                    nParties || nTempos
                      ? ` Then add ${count(nParties, 'party or plan', 'parties and plans')} and the tempos of ${songs(nTempos)}.`
                      : '';
                  const ok = await confirm(
                    'Import setup',
                    `Replace the settings, mixes, structures, blends and song tags on this device with ${summary}?${extra}` +
                      (switchId
                        ? ' The file also has another Spotify Client ID: you will be logged out and need to log in again.'
                        : ''),
                    'Import',
                  );
                  if (!ok) return;
                  const undoSetup = data.importBackup(b);
                  const pr = party.importParties(b.parties ?? []);
                  const tr = await importAllBpm(b.tempos ?? {});
                  const report =
                    `${summary}.` +
                    (nParties
                      ? `\n• Parties and plans: ${pr.added} added, ${pr.updated} updated to a newer version`
                      : '') +
                    (nTempos ? `\n• Tempos: ${tr.added} added, ${tr.kept} kept as they were here` : '');
                  if (switchId) await auth.setClientId(b.clientId!);
                  else {
                    await notify('Imported', report);
                    offerUndo('Setup imported', () => [undoSetup, pr.undo, tr.undo].forEach((undo) => undo()));
                  }
                } catch (e) {
                  notify('Import failed', e instanceof Error ? e.message : String(e));
                }
              }}
            />
          </View>
        </View>

        <SectionTitle>Song tempos</SectionTitle>
        <View style={styles.card}>
          <Text style={styles.muted}>
            Share the tempos you typed, tapped or confirmed with a friend. Export saves them as a file (tempos only
            found online are left out). Import adds a friend's tempos to yours: songs whose tempo you set, tapped or
            confirmed keep your value.
          </Text>
          <View style={styles.row}>
            <Button
              kind="secondary"
              title="Export tempos"
              style={{ flex: 1 }}
              onPress={async () => {
                try {
                  const bpm = await exportManualBpm();
                  const n = Object.keys(bpm).length;
                  if (!n) return notify('Nothing to export', 'You have not typed, tapped or confirmed any tempos yet.');
                  if (!(await confirm(`Exporting ${n} song tempo${n === 1 ? '' : 's'}`, '', 'OK'))) return;
                  await saveFile(tempoFileName(), JSON.stringify(makeTempoFile(bpm), null, 2));
                } catch (e) {
                  notify('Export failed', e instanceof Error ? e.message : String(e));
                }
              }}
            />
            <Button
              kind="secondary"
              title="Import tempos"
              style={{ flex: 1 }}
              onPress={async () => {
                try {
                  const text = await pickFile();
                  if (text == null) return;
                  const bpm = parseTempoFile(text);
                  const n = Object.keys(bpm).length;
                  const ok = await confirm(
                    'Import tempos',
                    `Add the tempos of ${songs(n)} from this file to yours?`,
                    'Import',
                  );
                  if (!ok) return;
                  const r = await importManualBpm(bpm);
                  await notify(
                    'Tempo import finished',
                    `• ${n} read from file\n• ${r.kept} skipped, already set locally\n• ${r.added} imported`,
                  );
                  if (r.added) offerUndo(`${songs(r.added)} given the tempo from the file`, r.undo);
                } catch (e) {
                  notify('Import failed', e instanceof Error ? e.message : String(e));
                }
              }}
            />
          </View>
        </View>

        <SectionTitle>Help</SectionTitle>
        <View style={styles.card}>
          <Button kind="secondary" title="Read the docs" onPress={openGuide} />
        </View>

        <SectionTitle>Account</SectionTitle>
        <View style={styles.card}>
          <Text style={styles.text}>
            {auth.user ? `Logged in as ${auth.user.name}` : 'Logged in (profile not loaded yet)'}
          </Text>
          {auth.user ? (
            <Text style={styles.muted}>
              Spotify user id: {auth.user.id} · owns {data.playlists.filter((p) => p.ownerId === auth.user!.id).length}{' '}
              of {data.playlists.length} playlists
            </Text>
          ) : null}
          <Text style={styles.muted}>
            {auth.ownClientId ? `Spotify app: Client ID …${auth.clientId.slice(-4)}` : 'Spotify app: not set up'}. To
            change it, log out: the login page has the setup.
          </Text>
          <Button
            kind="ghost"
            title="Log out"
            onPress={async () => {
              if (
                await confirm(
                  'Log out',
                  'Log out of Spotify? Your tags, rules and parties stay on this device.',
                  'Log out',
                )
              )
                await auth.logout();
            }}
          />
        </View>

        <Text style={[styles.muted, { textAlign: 'center', marginTop: 8 }]}>DanceHost · version {APP_VERSION}</Text>

        <PlaylistPicker
          visible={picking}
          title="Backup playlist"
          onClose={() => setPicking(false)}
          onPick={(p) => {
            data.updateSettings({ backupPlaylistId: p.id, backupPlaylistName: p.name });
            setPicking(false);
          }}
        />
      </FormScroll>
      <UndoBar />
    </View>
  );
}
