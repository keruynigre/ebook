import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { LOCAL_TTS_PORT, localVoiceBase, testLocalVoice } from '../lib/localVoice';
import { setSettings, useSettings } from '../lib/settings';
import { colors } from '../lib/theme';
import { Button, Card, ui } from './ui';

/** Settings card for reading aloud with Chatterbox on the person's computer. */
export function LocalVoiceCard() {
  const settings = useSettings();
  const [url, setUrl] = useState(settings.localTtsUrl ?? '');
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const guess = localVoiceBase('', settings.localImageUrl);

  const save = async () => {
    const base = localVoiceBase(url, settings.localImageUrl);
    setUrl(url.trim() ? base : '');
    setSettings({ localTtsUrl: url.trim() ? base : '' });
    setTesting(true);
    setMsg(null);
    try {
      const r = await testLocalVoice(base);
      setSettings({ localTtsVoices: r.voices });
      setMsg({
        ok: true,
        text: `Bağlandı (${r.device === 'cuda' ? 'ekran kartı' : r.device || 'işlemci'}). Sesler: ${r.voices.join(', ')}. Okuyucuda Sesli okuma menüsünden “Bilgisayar” sesini seçin.`,
      });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card style={{ gap: 10 }}>
      <Text style={ui.h2}>Bilgisayardan sesli okuma</Text>
      <Text style={ui.muted}>
        Bölümleri bilgisayardaki Chatterbox okur: doğal, Türkçe bilir, sınır yok. Bilgisayar açık, telefon aynı Wi-Fi’da
        olmalı.{'\n'}1. Bilgisayarda ebook klasöründeki pc\chatterbox\start.bat dosyasını çalıştırın (ilk seferde kurulum birkaç
        GB indirir). Windows ağ izni sorarsa izin verin.{'\n'}2. Adresi buraya yazın: bilgisayarın IP’si ve {LOCAL_TTS_PORT}{' '}
        portu. Boş bırakırsanız resim çizen bilgisayarın adresi kullanılır.{'\n'}3. Kendi sesinizi isterseniz 5-15 saniyelik temiz
        bir kaydı pc\chatterbox\voices klasörüne koyun, sonra burada yeniden deneyin.
      </Text>
      <TextInput
        value={url}
        onChangeText={setUrl}
        placeholder={guess || `http://192.168.1.20:${LOCAL_TTS_PORT}`}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={ui.input}
      />
      <View>
        <Button title="Kaydet ve bağlantıyı dene" onPress={save} busy={testing} disabled={!url.trim() && !guess} />
      </View>
      {msg && <Text style={msg.ok ? ui.muted : ui.error}>{msg.ok ? `✓ ${msg.text}` : msg.text}</Text>}
    </Card>
  );
}
