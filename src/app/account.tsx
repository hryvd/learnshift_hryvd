import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChalkboardTeacher, SignOut, Trash } from '@/components/ui/icons';

import { AccountManageSection } from '@/components/account/AccountManageSection';
import { DeleteAccountSheet } from '@/components/account/DeleteAccountSheet';
import { GuardianLinkRow } from '@/components/account/GuardianLinkRow';
import { PatyAvatar } from '@/components/mascot/Paty';
import { Card, IconButton, ListGroup, ListRow, Notice, PillButton, SheetHeader, Text, TextField } from '@/components/ui';
import { haptic } from '@/design/haptics';
import { useTheme } from '@/design/theme';
import { radius } from '@/design/tokens';
import { useLayout } from '@/hooks/useLayout';
import { useT } from '@/i18n/useT';
import { IS_PITCH } from '@/lib/config';
import * as api from '@/services/backend/api';
import { pullStudent } from '@/services/backend/sync';
import { forgetDevice } from '@/services/monitor';
import { useAppStore } from '@/store/useAppStore';
import { useAuth } from '@/store/useAuth';
import { KeyboardAwareScrollView, type KeyboardAwareScrollViewRef } from '@/components/ui/Keyboard';

/** Student account: family link, class, phone setup, sign out, delete. */
export default function Account() {
  const { c } = useTheme();
  const t = useT();
  const insets = useSafeAreaInsets();
  const { formMaxWidth, gutter } = useLayout();
  const profile = useAuth((s) => s.profile);
  const guardians = useAppStore((s) => s.guardians);
  const guardianName = useAppStore((s) => s.guardian.name);
  const accountRequests = useAppStore((s) => s.accountRequests);
  const classes = useAppStore((s) => s.classes);
  const { section } = useLocalSearchParams<{ section?: string }>();
  const scrollRef = useRef<KeyboardAwareScrollViewRef>(null);
  const classYRef = useRef<number | null>(null);
  const hasGuardian = guardians.length > 0;
  const pendingSignOut = accountRequests.find((r) => r.kind === 'sign_out' && r.status === 'pending');
  const approvedSignOut = accountRequests.find((r) => r.kind === 'sign_out' && r.status === 'approved');
  const declinedSignOut = !pendingSignOut && !approvedSignOut ? accountRequests.find((r) => r.kind === 'sign_out' && r.status === 'declined') : undefined;
  const pendingDelete = accountRequests.find((r) => r.kind === 'delete_account' && r.status === 'pending');
  const declinedDelete = !pendingDelete ? accountRequests.find((r) => r.kind === 'delete_account' && r.status === 'declined') : undefined;
  const [code, setCode] = useState<string | null>(null);
  const [classCode, setClassCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    if (IS_PITCH || profile?.role !== 'student') return;
    let live = true;
    api
      .myLinkCode(false)
      .then((x) => live && setCode(x))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [profile?.role]);
  useEffect(() => {
    if (section !== 'class' || classYRef.current == null) return;
    scrollRef.current?.scrollTo({ y: Math.max(0, classYRef.current - 12), animated: true });
  }, [section]);

  const loadCode = (regenerate: boolean) =>
    api
      .myLinkCode(regenerate)
      .then(setCode)
      .catch((e: Error) => setError(e.message));

  if (IS_PITCH) return <Redirect href="/privacy" />;
  if (!profile || profile.role !== 'student') return <Redirect href="/" />;

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await fn();
      await pullStudent(profile.id).catch(() => {});
    } catch (e) {
      setError((e as Error).message);
      haptic.warning();
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    if (hasGuardian) {
      if (approvedSignOut) {
        await api.completeAccountRequest(approvedSignOut.id).catch(() => {});
        await forgetDevice().catch(() => {});
        await api.signOut();
        router.replace('/onboarding');
        return;
      }
      if (pendingSignOut) {
        setInfo(t.acct.signOutReqPending);
        return;
      }
      await run(async () => {
        const req = await api.requestAccountAction('sign_out');
        const cur = useAppStore.getState();
        cur.hydrate({
          accountRequests: [
            { id: req.id, at: req.created_at, kind: req.kind, status: req.status },
            ...cur.accountRequests.filter((x) => x.id !== req.id),
          ],
        });
        setInfo(t.acct.signOutReqSent(guardianName));
        haptic.success();
      });
      return;
    }
    await forgetDevice().catch(() => {});
    await api.signOut();
    router.replace('/onboarding');
  };

  const pendingUnlinkFor = (guardianId: string) =>
    accountRequests.find((r) => r.kind === 'unlink' && r.status === 'pending' && r.targetId === guardianId);

  const requestUnlink = (guardianId: string, name: string) =>
    run(async () => {
      if (pendingUnlinkFor(guardianId)) return;
      const req = await api.requestUnlink(guardianId);
      const cur = useAppStore.getState();
      cur.hydrate({
        accountRequests: [
          { id: req.id, at: req.created_at, kind: req.kind, status: req.status, targetId: req.target_id },
          ...cur.accountRequests.filter((x) => x.id !== req.id),
        ],
      });
      setInfo(t.acct.unlinkSent(name));
      haptic.success();
    });

  const cancelUnlink = (id: string) =>
    run(async () => {
      const cur = useAppStore.getState();
      cur.resolveAccountRequest(id, 'cancelled');
      await api.cancelAccountRequest(id);
    });

  /** Runs from the delete sheet; throws so the sheet can show the error. */
  const deleteAccount = async () => {
    setError(null);
    setInfo(null);
    if (hasGuardian) {
      if (pendingDelete) return;
      const req = await api.requestAccountAction('delete_account');
      const cur = useAppStore.getState();
      cur.hydrate({
        accountRequests: [
          { id: req.id, at: req.created_at, kind: req.kind, status: req.status },
          ...cur.accountRequests.filter((x) => x.id !== req.id),
        ],
      });
      setDeleteOpen(false);
      setInfo(t.acct.delReqSent(guardianName));
      haptic.success();
      return;
    }
    await forgetDevice().catch(() => {});
    await api.deleteAccount();
    setDeleteOpen(false);
    router.replace('/onboarding');
  };

  return (
    <View
      style={[styles.root, { backgroundColor: c.bg, paddingTop: Platform.OS === 'android' ? insets.top : 0 }]}
    >
      <SheetHeader title="Account" right={{ label: t.common.done, onPress: () => router.back() }} />
      <KeyboardAwareScrollView bottomOffset={24}
        ref={scrollRef}
        contentContainerStyle={[
          styles.body,
          { paddingHorizontal: gutter, maxWidth: formMaxWidth, paddingBottom: insets.bottom + 48 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Card style={styles.me}>
          <PatyAvatar size={52} />
          <View style={styles.flex}>
            <Text variant="title" numberOfLines={1}>
              {profile.display_name}
            </Text>
            <Text variant="caption" numberOfLines={1}>
              {t.acct.signedInAs(profile.email)}
            </Text>
          </View>
        </Card>

        {error ? <Notice text={error} /> : null}
        {info ? <Notice text={info} tone="success" /> : null}

        <AccountManageSection copy={t.manage} />

        <Text variant="overline" style={styles.label}>
          {t.profile.guardian}
        </Text>
        {guardians.length ? (
          <ListGroup>
            {guardians.map((g) => {
              const pending = pendingUnlinkFor(g.id);
              const latest = accountRequests.find((r) => r.kind === 'unlink' && r.targetId === g.id);
              const declined = !pending && latest?.status === 'declined';
              return (
                <GuardianLinkRow
                  key={g.id}
                  name={g.name}
                  status={pending ? t.acct.unlinkPending : declined ? t.acct.unlinkDeclined(g.name) : t.profile.linked}
                  action={
                    pending
                      ? {
                          label: t.acct.unlinkCancel,
                          busy,
                          onPress: () => cancelUnlink(pending.id),
                        }
                      : { label: t.acct.unlinkReq, busy, onPress: () => requestUnlink(g.id, g.name) }
                  }
                />
              );
            })}
          </ListGroup>
        ) : null}
        {hasGuardian ? (
          <Text variant="caption" color="textSecondary" style={styles.unlinkNote}>
            {t.acct.unlinkNote}
          </Text>
        ) : null}
        <Card style={styles.gap}>
          <Text variant="subhead">{t.acct.linkSub}</Text>
          <View style={styles.code} accessible accessibilityLabel={(code ?? '').split('').join(' ')}>
            {(code ?? '······').split('').map((d, k) => (
              <View key={k} style={[styles.codeBox, { backgroundColor: c.inset }, k === 3 && styles.codeGap]}>
                <Text variant="title" tabular>
                  {d}
                </Text>
              </View>
            ))}
          </View>
          <PillButton label={t.acct.newCode} kind="neutral" size="sm" onPress={() => loadCode(true)} />
        </Card>

        <View
          style={styles.classSection}
          onLayout={(e) => {
            const y = e.nativeEvent.layout.y;
            classYRef.current = y;
            if (section === 'class') scrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
          }}
        >
          <Text variant="overline" style={styles.label}>
            {t.acct.classTitle}
          </Text>
          {classes.length ? (
            <ListGroup>
              {classes.map((k) => (
                <ListRow
                  key={k.id}
                  title={k.name}
                  icon={<ChalkboardTeacher size={20} weight="fill" color={c.tabInsights} />}
                  chevron={false}
                  right={
                    <IconButton
                      kind="close"
                      tone="inset"
                      size={32}
                      accessibilityLabel={`Leave ${k.name}`}
                      onPress={() => run(() => api.leaveClass(k.id))}
                    />
                  }
                />
              ))}
            </ListGroup>
          ) : null}
          <Card style={styles.gap}>
            <TextField
              label={t.acct.classCode}
              placeholder="ABC234"
              value={classCode}
              onChangeText={(v) => setClassCode(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
              code
              autoCapitalize="characters"
            />
            <PillButton
              label={t.acct.join}
              disabled={busy || classCode.length < 6}
              onPress={() =>
                run(async () => {
                  const r = await api.joinClass(classCode);
                  setClassCode('');
                  setInfo(t.acct.joined(r.name));
                  haptic.success();
                })
              }
            />
          </Card>
        </View>

        <ListGroup style={styles.spaced}>
          <ListRow
            title={
              !hasGuardian
                ? t.acct.signOut
                : approvedSignOut
                  ? t.acct.signOutApproved
                  : pendingSignOut
                    ? t.acct.signOutReqPending
                    : t.acct.signOutReq
            }
            value={declinedSignOut && !pendingSignOut ? t.lock.declined : undefined}
            icon={<SignOut size={20} weight="bold" color={c.text} />}
            chevron={false}
            onPress={() => {
              void signOut();
            }}
          />
        </ListGroup>

        <ListGroup style={styles.danger}>
          <ListRow
            title={hasGuardian ? (pendingDelete ? t.acct.delReqPending : t.acct.delReq) : t.manage.deleteRow}
            value={declinedDelete && !pendingDelete ? t.lock.declined : undefined}
            icon={<Trash size={20} weight="bold" color={c.danger} />}
            destructive
            onPress={() => setDeleteOpen(true)}
          />
        </ListGroup>
      </KeyboardAwareScrollView>
      <DeleteAccountSheet
        visible={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        copy={t.manage}
        role="student"
        request={hasGuardian ? { guardianName, pending: !!pendingDelete } : undefined}
        onConfirm={deleteAccount}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  body: { gap: 10, width: '100%', alignSelf: 'center' },
  classSection: { gap: 10 },
  me: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  gap: { gap: 12, alignItems: 'stretch' },
  label: { marginTop: 14, paddingHorizontal: 4 },
  unlinkNote: { paddingHorizontal: 4 },
  code: { flexDirection: 'row', gap: 6, alignSelf: 'center' },
  codeBox: { width: 40, height: 52, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  codeGap: { marginLeft: 10 },
  spaced: { marginTop: 18 },
  danger: { marginTop: 28 },
});
