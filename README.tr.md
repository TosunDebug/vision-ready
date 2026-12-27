# VisionReady

[![CI](https://github.com/TosunDebug/vision-ready/actions/workflows/ci.yml/badge.svg)](https://github.com/TosunDebug/vision-ready/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Uygulamanız bir video akışına güvenmeden önce akışın asgari parlaklık, boyut ve kare sıklığı koşullarınızı karşılayıp karşılamadığını öğrenin. Betik yapay sayılar kullanır; önce [paketi kurun](#github-sürümünden-kurulum):

```js
// dark.mjs: neredeyse siyah, 30 Hz bir akış
import { evaluateProfile } from '@tosundebug/vision-ready';

const result = evaluateProfile(
  { meanLuma: 12, presentationCadenceHz: 30 },
  { version: 1, rules: {
    meanLuma: { required: true, min: 50 },
    presentationCadenceHz: { required: true, min: 10 }
  } }
);
console.log('overall', result.status);
for (const m of result.metrics) console.log(m.metric, m.value, m.status, m.reason);
```

```text
$ node dark.mjs
overall FAIL
meanLuma 12 FAIL OUT_OF_RANGE
presentationCadenceHz 30 OK IN_RANGE
```

**0.1.0-alpha.1 — mevcut video akışını ölçme ve açık profil değerlendirme katmanı.**

VisionReady, uygulamanızın zaten sahip olduğu video akışından yerel ölçüm alır. Belirttiğiniz zorunlu kuralları değerlendirir; ölçülemeyen değeri UNKNOWN olarak bırakır. TypeScript/ESM çekirdeği SSR ortamında yüklenebilir. Üretim bağımlılığı yoktur.

Bu alfanın tarayıcı kanıtı yalnız **sentetik Chromium** akışına aittir. Gerçek kamera, kamera izni, mobil cihaz, Firefox veya WebKit doğrulanmış değildir. OK, yalnız yapılandırılmış zorunlu kuralların geçtiği anlamına gelir; kameranın işe hazır veya görüntünün kalibre edilmiş olduğu anlamına gelmez.

[API ayrıntıları](docs/API.md) · [Doğrulama sınırı](docs/VALIDATION.md) · [Katkı](CONTRIBUTING.md) · [Güvenlik](SECURITY.md) · [English](README.md)

## GitHub sürümünden kurulum

Node.js 22 veya üstüyle proje dizininizde çalıştırın. Komut, derlenmiş paketi GitHub’dan indirir. Paket henüz npm kayıt dizininde yok.

```sh
npm install https://github.com/TosunDebug/vision-ready/releases/download/v0.1.0-alpha.1/tosundebug-vision-ready-0.1.0-alpha.1.tgz?download=1
```

SHA-256 `0a261331bbee64e6045a16ae42e9a0ab9076171665930e2079a6aeb17312c4e9`

## Sentetik demoyu çalıştırma

Node 22 veya üstü ve Git ile:

~~~sh
git clone --depth 1 --branch v0.1.0-alpha.1 https://github.com/TosunDebug/vision-ready.git
cd vision-ready
npm ci --ignore-scripts
npm test
npm run demo
~~~

Terminalde yazdırılan yerel adresi açın. Varsayılan port 4174'tür. Demo, bir canvas üzerinden yapay video akışı üretir. Kamera açmaz ve medya izni istemez. Sahneyi ve görünen eşikleri değiştirip ölçümü başlatabilir veya iptal edebilirsiniz.

Sentetik akışın sahibi demodur; işi bittiğinde kendi akışını durdurur. Kütüphane, kendisine verilen akışın track'lerini durdurmaz.

Bu kaynak, alfa yayın adayıdır. npm yayını ayrı bir işlemdir. Paket henüz npm registry'de yok. Kendi projenizde (klonun yanındaki mevcut bir dizin) kullanmak için arşivi etiketli kaynaktan üretip o dosyayı kurun:

```sh
git clone --depth 1 --branch v0.1.0-alpha.1 https://github.com/TosunDebug/vision-ready.git
cd vision-ready
npm ci --ignore-scripts
npm pack
cd ../your-project
npm install ../vision-ready/tosundebug-vision-ready-0.1.0-alpha.1.tgz
```

`npm install github:TosunDebug/vision-ready` kullanmayın: komut başarıyla biter ama derlenmiş `dist/` kurmaz.

## Var olan akışı ölçme

~~~ts
import { observeBorrowedStream } from '@tosundebug/vision-ready';

const controller = new AbortController();
const observation = observeBorrowedStream(existingStream, {
  durationMs: 5000,
  signal: controller.signal,
  profile: {
    version: 1,
    rules: {
      meanLuma: { required: true, min: 50, max: 220 },
      presentationCadenceHz: { required: true, min: 10, warnMin: 15 },
      relativeDetail: { required: false, min: 100 }
    }
  }
});

const report = await observation.result;
observation.dispose();
~~~

Buradaki eşikler yalnız kullanım örneğidir; kalibre edilmiş hazır ayar değildir. Akışı edinmek ve gerçek ihtiyacınıza uygun eşik seçmek uygulamanızın sorumluluğundadır.

Kütüphane kendi video/canvas/callback/timer kaynaklarını temizler. Çağıranın akışına track eklemez, track çıkarmaz, enabled değerini veya constraints ayarını değiştirmez. getUserMedia çağırmaz; cihaz listesi veya cihaz kimliği okumaz.

## Sonucu doğru okuyun

| Durum | Genel sonuç |
|---|---|
| Profil verilmemiş veya null | UNKNOWN; profileEvaluated=false |
| Geçerli profil boş veya tüm kurallar isteğe bağlı | UNKNOWN; zorunlu kural yok |
| Bilinen bir zorunlu değer sınırı aşmış | FAIL |
| Zorunlu başarısızlık yok ama zorunlu bir değer bilinmiyor | UNKNOWN |
| Tüm zorunlu değerler biliniyor; biri uyarı bandında | WARN |
| Tüm zorunlu kurallar geçmiş | OK |

İsteğe bağlı bir kural FAIL olsa da ayrıntıda görünür; genel sonucu değiştirmez. scope alanı required_rules_only değerini taşır.

Her kuralda açık boolean required ve en az bir sonlu min/max gerekir. warnMin/warnMax, ana sınırların içinde kalan tercih edilen bandı tanımlar. Boş nesne, yanlış sürüm, tanınmayan alan/metrik, eksik required, eksik sınır, ters aralık, NaN veya Infinity geçersizdir: INVALID_PROFILE hatası üretilir. Geçersiz politika sessizce “uygun” sayılmaz.

Profil, gözlem başlamadan doğrulanır ve kopyalanır. Çağıranın sonradan profili değiştirmesi devam eden ölçümü değiştirmez.

## Ölçüm sınırları

presentationCadenceHz, tarayıcının sunduğu karelerin ardışık gözlem aralıklarından hesaplanır. Kamera sensörünün FPS'i değildir. intervalStdDevMs, bu aralıkların milisaniye cinsinden popülasyon standart sapmasıdır. En az altı gözlem ve 250 ms gerekir. Eksik callback, bozuk/sırası gerileyen zaman bilgisi veya yetersiz örnek UNKNOWN üretir; callback boşluğu “kamera kare düşürdü” diye yorumlanmaz.

lastSample içindeki görüntü istatistikleri son küçük örneğe aittir; bütün pencerenin ortalaması değildir. Örnek, oranı korunarak en fazla 64 × 48 piksele indirilir. meanLuma kodlanmış RGB yoğunluğu tahminidir; fiziksel ışık ölçümü değildir. relativeDetail, sahne ve ölçekle değişen Laplasyen varyansıdır. Düz bir görüntü tek başına optik bulanıklık kanıtı değildir.

lastSample.width/height küçük örneğin boyutudur. Kaynak kare boyutu sourceDimensions ve frameWidth/frameHeight alanlarında ayrı tutulur. Karanlık/doygun piksel eşikleri lastSample.thresholds içinde görünür; tarayıcı adaptöründe varsayılanları 20 ve 235'tir.

Varsayılan süre 5000 ms, izin verilen aralık 250–10000 ms'dir. Başlangıç gecikmesi bu süreye dahildir. En fazla 120 gözlem tutulur. JavaScript iş döngüsü gecikirse timer da gecikir; kesin gerçek zaman garantisi verilmez. İlk kısa pencerede sıfır örnek alınması mümkündür ve sonuç UNKNOWN kalır.

## İptal ve sahiplik

abort/dispose, gizlenen sayfa, değişen kaynak, kapanan veya kullanılamayan track, oynatma ve piksel okuma hatası yapılandırılmış UNKNOWN raporuyla sonuçlanır. Daha önce alınmış iyi örnekler bu sonlanmaları OK'ye çeviremez. dispose tekrar çağrılabilir.

Seçilen video track'inin kimliği her karede ve süre sonunda kontrol edilir. Bu sınırlarda görülen ekleme/çıkarma/değiştirme source_changed üretir. İki gözlem arasında olup geri alınan bir değişikliğin mutlaka yakalanacağı iddia edilmez.

Ham piksel, video, ses, cihaz etiketi/kimliği veya stream nesnesi rapora konmaz. Üretim kodunda ağ, kayıt, telemetri veya konsola veri yazma yolu yoktur. Demo da yalnız yerel sentetik içerik kullanır.

MIT lisanslı bu alfa, mevcut akış için küçük bir ölçüm ve kural katmanıdır. Gerçek cihaz uyumu ve sahada kamera hazırlığı ayrı doğrulama gerektirir.
