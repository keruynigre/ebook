import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { Alert, Switch, Text, TextInput, View } from 'react-native';

import { normalizeBase, testLocal } from '../lib/localImage';
import { chooseStyleImage, clearStyleImage, distinctLooks, drawAhead, MAX_STYLE, removeStyleImage, resetCharacterCards, styleParts } from '../lib/comic';
import { COMIC_COUNTS, panelRange, type ComicQuality } from '../lib/comicCore';
import { allBooks } from '../lib/library';
import { setSettings, useSettings } from '../lib/settings';
import { colors } from '../lib/theme';
import { Button, Card, ui } from './ui';

const AHEAD = [0, 5, 10, 20, 50];

/** Settings card for pictures in the text (drawn on the person's computer). */
const QUALITIES: { id: ComicQuality; label: string; note: string }[] = [
  { id: 'ultra', label: 'Çok yüksek', note: '1472×1104; arka plandaki yüzler daha düzgün, ama her resim 2-3 kat uzun sürer.' },
  { id: 'high', label: 'Yüksek', note: '1024×768.' },
  { id: 'balanced', label: 'Dengeli', note: '768×576; telefonda fark çok az.' },
  { id: 'saver', label: 'Tasarruflu', note: '640×480; çizgiler biraz yumuşar.' },
];

export function CloudflareCard() {
  const settings = useSettings();
  const webtoon = settings.comicLook === 'webtoon';
  const [styleBusy, setStyleBusy] = useState(false);
  const [url, setUrl] = useState(settings.localImageUrl ?? '');
  const [key, setKey] = useState(settings.localImageKey ?? '');
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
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

  const [looksBusy, setLooksBusy] = useState(false);
  const makeDistinct = async () => {
    const book = allBooks()
      .filter((b) => b.progress)
      .sort((a, b) => (b.progress?.updatedAt ?? 0) - (a.progress?.updatedAt ?? 0))[0];
    if (!book?.progress) {
      Alert.alert('Önce bir kitap okumaya başla.');
      return;
    }
    setLooksBusy(true);
    try {
      const n = await distinctLooks(book.id, book.progress.index);
      Alert.alert(book.title, n ? `${n} karakterin görünüşü yenilendi. Görmek için bir bölümde “Bölümün resimlerini baştan seç” de.` : 'Değiştirilecek karakter bulunamadı (henüz resimli bölüm yok).');
    } catch (e) {
      Alert.alert('Olmadı', (e as Error).message);
    } finally {
      setLooksBusy(false);
    }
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
        konuşmalarına) yazının içinde resim eklenir: Gemini anları seçer, bilgisayarındaki model çizer. Resme basılı tutarak
        yeniden çizdirebilirsin.
      </Text>
      <View style={{ gap: 8 }}>
        <Text style={ui.muted}>
          Resimleri bilgisayardaki Unsloth (Qwen-Image) çizer; sınır yok, yalnızca bilgisayar açık ve telefon aynı Wi-Fi’da
          (ya da Tailscale ile bağlı) olmalı.{'\n'}1. Unsloth → Ayarlar → Uzak ve LAN: ağdan erişimi açın, orada yazan adresi
          (ör. http://192.168.1.20:8888) buraya yazın.{'\n'}2. Ayarlar → API: bir anahtar oluşturup yapıştırın (anahtarsız
          erişimi açtıysanız boş bırakın).{'\n'}3. Görseller sayfasında Qwen-Image modelini yükleyin.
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
      <View style={[ui.row, { flexWrap: 'wrap' }]}>
        {QUALITIES.map((q) => (
          <Button
            key={q.id}
            small
            title={q.label}
            variant={settings.comicQuality === q.id ? 'primary' : 'secondary'}
            onPress={() => setSettings({ comicQuality: q.id })}
            style={{ flexGrow: 1 }}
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
        Bilgisayarda çizim hakkı sınırı yok; ancak her resim bilgisayarın hızına göre biraz sürer.{' '}
        Önceden resimleri seçilmiş bölümler değişmez; resme basılı tutup “Bölümün resimlerini baştan seç” diyebilirsin.
      </Text>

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

      <Text style={[ui.text, { marginTop: 6 }]}>Karakterleri birbirinden ayır</Text>
      <Text style={ui.muted}>
        Ana karakterler birbirine benziyorsa Gemini her birine romana uygun ama farklı bir saç, yüz, yapı, kıyafet rengi ve
        kendine özgü bir ayrıntı verir (son okunan kitap). Sonraki resimlerde kullanılır; eski resimler değişmez.
      </Text>
      <Button title="Görünüşleri ayırt edici yap" variant="secondary" busy={looksBusy} onPress={makeDistinct} />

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
