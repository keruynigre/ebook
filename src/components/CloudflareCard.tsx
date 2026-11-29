import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { Alert, Linking, Pressable, Switch, Text, TextInput, View } from 'react-native';

import { listAccounts } from '../lib/cloudflare';
import { normalizeBase, testLocal } from '../lib/localImage';
import { chooseStyleImage, clearStyleImage, drawAhead, MAX_STYLE, removeStyleImage, resetCharacterCards, styleParts } from '../lib/comic';
import { chapterCost, COMIC_COUNTS, panelRange, type ComicQuality } from '../lib/comicCore';
import { allBooks } from '../lib/library';
import { setCfToken, setSettings, useSettings } from '../lib/settings';
import { colors } from '../lib/theme';
import { Button, Card, ui } from './ui';

const AHEAD = [0, 5, 10, 20, 50];

const TOKEN_PAGE = 'https://dash.cloudflare.com/profile/api-tokens';

/** Settings card for the Cloudflare Workers AI token that draws comic panels. */
const QUALITIES: { id: ComicQuality; label: string; note: string }[] = [
  { id: 'high', label: 'Yüksek', note: '1024×768.' },
  { id: 'balanced', label: 'Dengeli', note: '768×576; telefonda fark çok az.' },
  { id: 'saver', label: 'Tasarruflu', note: '640×480; çizgiler biraz yumuşar.' },
];

export function CloudflareCard() {
  const settings = useSettings();
  const webtoon = settings.comicLook === 'webtoon';
  const [token, setToken] = useState('');
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [styleBusy, setStyleBusy] = useState(false);
  const [url, setUrl] = useState(settings.localImageUrl ?? '');
  const [key, setKey] = useState(settings.localImageKey ?? '');
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const local = settings.imageSource === 'local';
  const saveLocal = async () => {
    const base = normalizeBase(url);
    setUrl(base);
    setSettings({ localImageUrl: base, localImageKey: key.trim() });
    setTesting(true);
    setTestMsg(null);
    try {
      setTestMsg({ ok: true, text: await testLocal(base, key.trim()) });
    } catch (e) {
      setTestMsg({ ok: false, text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };
  // Re-read the files whenever the style changes (the version is bumped on every change).
  const parts = useMemo(() => styleParts(), [settings.comicStyleVersion, settings.comicStyleRef]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (fn: () => Promise<unknown>) => {
    setStyleBusy(true);
    try {
      await fn();
    } catch (e) {
      Alert.alert('Görsel eklenemedi', (e as Error).message);
    } finally {
      setStyleBusy(false);
    }
  };

  const save = async () => {
    const t = token.trim();
    if (!t) return;
    setBusy(true);
    setError('');
    setNote('');
    try {
      let id = account.trim() || settings.cfAccountId;
      if (!id) {
        const list = await listAccounts(t).catch(() => []);
        if (list.length === 1) id = list[0].id;
        else if (list.length > 1) throw new Error(`Birden fazla hesap var (${list.map((a) => a.name).join(', ')}). Hesap kimliğini de yapıştırın.`);
        else throw new Error('Hesap kimliği bulunamadı. Cloudflare panelinde sağ üstteki menüden “Account ID”yi kopyalayıp aşağıya yapıştırın.');
      }
      await setCfToken(t);
      setSettings({ cfAccountId: id });
      setToken('');
      setAccount('');
      setNote('Cloudflare anahtarı kaydedildi.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    await setCfToken(null);
    setSettings({ cfAccountId: '' });
    setNote('Cloudflare anahtarı silindi.');
  };

  const drawNow = () => {
    const book = allBooks()
      .filter((b) => b.progress)
      .sort((a, b) => (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0))[0];
    if (!book?.progress) {
      Alert.alert('Önce bir kitap okumaya başla.');
      return;
    }
    const n = drawAhead(book.id, book.progress.index, settings.comicAhead || 10);
    Alert.alert(
      book.title,
      n ? `${book.progress.index + 2}. bölümden itibaren ${n} bölüm çizim sırasına alındı. Uygulama açık ve bilgisayar açık kalmalı.` : 'Sonraki bölümlerin resimleri zaten hazır (ya da bölümler henüz indirilmemiş).',
    );
  };

  return (
    <Card style={{ gap: 10 }}>
      <Text style={ui.h2}>Resimli okuma</Text>
      <Text style={ui.muted}>
        Okuyucudaki resim düğmesi açıkken bölümün önemli anlarına (özellikle ana karakterin ve önemli karakterlerin
        konuşmalarına) yazının içinde resim eklenir: Gemini anları seçer, FLUX modeli çizer. Resme basılı tutarak
        yeniden çizdirebilirsin.
      </Text>
      <Text style={[ui.text, { marginTop: 4 }]}>Resimleri kim çizsin?</Text>
      <View style={ui.row}>
        <Button small title="Cloudflare" variant={local ? 'secondary' : 'primary'} onPress={() => setSettings({ imageSource: 'cloudflare' })} style={{ flex: 1 }} />
        <Button small title="Bilgisayarım" variant={local ? 'primary' : 'secondary'} onPress={() => setSettings({ imageSource: 'local' })} style={{ flex: 1 }} />
      </View>
      {local ? (
        <View style={{ gap: 8 }}>
          <Text style={ui.muted}>
            Bilgisayardaki Unsloth çizer; sınır yok, yalnızca bilgisayar açık ve telefon aynı Wi-Fi’da olmalı.{'\n'}1. Unsloth →
            Ayarlar → Uzak ve LAN: ağdan erişimi açın, orada yazan adresi (ör. http://192.168.1.20:8888) buraya yazın.{'\n'}2.
            Ayarlar → API: bir anahtar oluşturup yapıştırın (anahtarsız erişimi açtıysanız boş bırakın).{'\n'}3. Ayarlar → API:
            “Görüntü ve video modelini isteğe göre değiştir”i açın ya da Görseller sayfasında FLUX.2 klein modelini yükleyin.
          </Text>
          <TextInput
            value={url}
            onChangeText={setUrl}
            placeholder="http://192.168.1.20:8888"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={ui.input}
          />
          <TextInput
            value={key}
            onChangeText={setKey}
            placeholder="Unsloth API anahtarı (sk-unsloth-…), anahtarsızsa boş"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            style={ui.input}
          />
          <Button title="Kaydet ve bağlantıyı dene" onPress={saveLocal} busy={testing} disabled={!url.trim()} />
          {testMsg && <Text style={testMsg.ok ? ui.muted : ui.error}>{testMsg.ok ? `✓ ${testMsg.text}` : testMsg.text}</Text>}
        </View>
      ) : (
        <>
      <Text style={ui.text}>
        {settings.hasCfToken && settings.cfAccountId ? '✓ Cloudflare anahtarı kayıtlı.' : 'Henüz Cloudflare anahtarı yok.'}
      </Text>
      {!settings.hasCfToken && (
        <View style={{ gap: 6 }}>
          <Text style={ui.muted}>
            1. Aşağıdaki bağlantıyı açıp Cloudflare hesabınızla girin.{'\n'}2. “Create Token” → “Workers AI” şablonunu
            seçin (“Use template”) → “Continue to summary” → “Create Token”.{'\n'}3. Çıkan anahtarı kopyalayıp buraya
            yapıştırın ve “Kaydet”e basın.
          </Text>
          <Pressable onPress={() => Linking.openURL(TOKEN_PAGE)}>
            <Text style={{ color: colors.accent, fontWeight: '700' }}>dash.cloudflare.com/profile/api-tokens ↗</Text>
          </Pressable>
        </View>
      )}
      <TextInput
        value={token}
        onChangeText={setToken}
        placeholder={settings.hasCfToken ? 'Yeni anahtarla değiştir' : 'Cloudflare API anahtarı'}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        style={ui.input}
      />
      <TextInput
        value={account}
        onChangeText={setAccount}
        placeholder={settings.cfAccountId ? `Hesap kimliği: ${settings.cfAccountId.slice(0, 6)}…` : 'Hesap kimliği (boş bırakılabilir)'}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        style={ui.input}
      />
      <View style={ui.row}>
        <Button title="Kaydet" onPress={save} busy={busy} disabled={!token.trim()} style={{ flex: 1 }} />
        {settings.hasCfToken && <Button title="Anahtarı sil" variant="danger" onPress={remove} />}
      </View>
      {!!error && <Text style={ui.error}>{error}</Text>}
      {!!note && <Text style={ui.muted}>{note}</Text>}
        </>
      )}

      <Text style={[ui.text, { marginTop: 6 }]}>Çizim tarzı</Text>
      <View style={ui.row}>
        <Button small title="Klasik" variant={webtoon ? 'secondary' : 'primary'} onPress={() => setSettings({ comicLook: 'classic' })} style={{ flex: 1 }} />
        <Button small title="Modern manhua" variant={webtoon ? 'primary' : 'secondary'} onPress={() => setSettings({ comicLook: 'webtoon' })} style={{ flex: 1 }} />
      </View>
      <Text style={ui.muted}>
        {webtoon
          ? 'Renkli, dikey resimler; parlak dijital boyama, enerji efektleri, eğik ve aşağıdan/yukarıdan çarpıcı kamera açıları. Eski bölümler için resme basılı tutup “baştan seç” deyin.'
          : 'Yatay resimler, sakin kamera. Renkli ya da siyah-beyaz.'}
      </Text>

      {!webtoon && (
        <View style={[ui.row, { justifyContent: 'space-between', marginTop: 6 }]}>
          <View style={{ flex: 1 }}>
            <Text style={ui.text}>Renkli çiz</Text>
            <Text style={ui.muted}>Kapalıysa siyah-beyaz. Değişiklik yeni çizilen karelerde görünür.</Text>
          </View>
          <Switch value={settings.comicColor} onValueChange={(v) => setSettings({ comicColor: v })} trackColor={{ true: colors.accent }} />
        </View>
      )}

      <Text style={[ui.text, { marginTop: 6 }]}>Çizim kalitesi</Text>
      <View style={ui.row}>
        {QUALITIES.map((q) => (
          <Button
            key={q.id}
            small
            title={q.label}
            variant={settings.comicQuality === q.id ? 'primary' : 'secondary'}
            onPress={() => setSettings({ comicQuality: q.id })}
            style={{ flex: 1 }}
          />
        ))}
      </View>
      <Text style={ui.muted}>
        {(() => {
          const note = QUALITIES.find((q) => q.id === settings.comicQuality)?.note ?? '';
          // Modern manhua pictures are the same size turned upright.
          return webtoon ? note.replace(/(\d+)×(\d+)/, (_, w, h) => `${h}×${w} (dikey)`) : note;
        })()}
      </Text>

      <Text style={[ui.text, { marginTop: 6 }]}>Bölüm başına resim sayısı</Text>
      <View style={[ui.row, { flexWrap: 'wrap' }]}>
        {COMIC_COUNTS.map((n) => (
          <Button
            key={n}
            small
            title={n === 0 ? 'Otomatik' : String(n)}
            variant={(settings.comicCount ?? 0) === n ? 'primary' : 'secondary'}
            onPress={() => setSettings({ comicCount: n })}
          />
        ))}
      </View>
      <Text style={ui.muted}>
        {(settings.comicCount ?? 0) === 0
          ? `Otomatik: kaliteye göre ${panelRange(settings.comicQuality).join('-')} resim.`
          : `Her bölüme ${settings.comicCount} resim.`}{' '}
        {local
          ? 'Bilgisayarda çizim hakkı sınırı yok; ancak her resim bilgisayarın hızına göre biraz sürer.'
          : `Ücretsiz günlük hakla yaklaşık ${Math.floor(10_000 / chapterCost(settings.comicQuality, settings.comicCount ?? 0))} bölüm çizilir (yeni karakterlerin kartları da biraz harcar).`}{' '}
        Önceden resimleri seçilmiş bölümler değişmez; resme basılı tutup “Bölümün resimlerini baştan seç” diyebilirsin.
      </Text>

      {local && (
        <>
          <Text style={[ui.text, { marginTop: 6 }]}>Önceden çiz</Text>
          <View style={[ui.row, { flexWrap: 'wrap' }]}>
            {AHEAD.map((n) => (
              <Button
                key={n}
                small
                title={n === 0 ? 'Kapalı' : `${n} bölüm`}
                variant={(settings.comicAhead ?? 10) === n ? 'primary' : 'secondary'}
                onPress={() => setSettings({ comicAhead: n })}
              />
            ))}
          </View>
          <Text style={ui.muted}>
            Bilgisayar açıkken okuduğun yerden sonraki bu kadar bölümün resimleri de çizilir; bilgisayar kapalıyken onları resimleriyle okursun. Okurken kendiliğinden olur; “Şimdi çiz” ile okumadan da başlatabilirsin (uygulama açık kalmalı).
          </Text>
          <Button small title={`Şimdi çiz (son okunan kitap, ${settings.comicAhead || 10} bölüm)`} onPress={drawNow} />
        </>
      )}

      <Text style={[ui.text, { marginTop: 6 }]}>Tarz görselleri</Text>
      <Text style={ui.muted}>
        Beğendiğin çizgi roman / manga sayfalarından en fazla {MAX_STYLE} tane seçersen kareler o tarza benzer çizilir.
        Birden fazla seçersen yan yana tek resimde birleştirilir; böylece karakter kartlarına yer kalır. Seçmezsen yazılı
        tarif kullanılır.
      </Text>
      {parts.length > 0 && (
        <View style={[ui.row, { flexWrap: 'wrap' }]}>
          {parts.map((p, i) => (
            <View key={`${p.uri}-${settings.comicStyleVersion}`} style={{ alignItems: 'center', gap: 4 }}>
              <Image source={{ uri: p.uri }} style={{ width: 96, height: 128, borderRadius: 8 }} contentFit="cover" cachePolicy="none" />
              <Button small title="Kaldır" variant="danger" onPress={() => run(() => removeStyleImage(i))} />
            </View>
          ))}
        </View>
      )}
      <View style={ui.row}>
        {parts.length < MAX_STYLE && (
          <Button
            title={parts.length ? 'Görsel ekle' : 'Görsel seç'}
            variant="secondary"
            busy={styleBusy}
            onPress={() => run(chooseStyleImage)}
            style={{ flex: 1 }}
          />
        )}
        {parts.length > 1 && <Button title="Tümünü kaldır" variant="danger" onPress={clearStyleImage} />}
      </View>

      <Text style={[ui.text, { marginTop: 6 }]}>Karakter kartları</Text>
      <Text style={ui.muted}>
        Her karakter için bir kez çizilen ve her resimde örnek olarak kullanılan portreler. Tarzı değiştirdiysen ya da yüzler
        beğenmediğin gibi çıktıysa yeniden çizdir; kartlar bir sonraki resimde yeni tarzla çizilir.
      </Text>
      <Button
        title="Karakter kartlarını yeniden çiz"
        variant="secondary"
        onPress={() =>
          Alert.alert('Karakter kartları yeniden çizilsin mi?', 'Bütün kitaplardaki kartlar silinir; gerektikçe yeni tarzla baştan çizilir. Önceki resimler değişmez.', [
            { text: 'Vazgeç', style: 'cancel' },
            {
              text: 'Yeniden çiz',
              onPress: () => {
                const n = resetCharacterCards();
                Alert.alert('Tamam', n ? `${n} kart silindi. Yeni resimlerde baştan çizilecek.` : 'Silinecek kart yoktu.');
              },
            },
          ])
        }
      />
    </Card>
  );
}
