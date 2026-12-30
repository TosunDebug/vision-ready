# VisionReady

[![CI](https://github.com/TosunDebug/vision-ready/actions/workflows/ci.yml/badge.svg)](https://github.com/TosunDebug/vision-ready/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![npm alpha](https://img.shields.io/npm/v/%40tosundebug%2Fvision-ready/alpha?label=npm%20alpha)](https://www.npmjs.com/package/@tosundebug/vision-ready)

Uygulamanız bir video akışına güvenmeden önce akışın asgari parlaklık, boyut ve kare sıklığı koşullarınızı karşılayıp karşılamadığını öğrenin. [Paketi kurun](#kurulum) ve bu sentetik örneği `dark.mjs` adıyla kaydedin.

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

**0.1.0-alpha.4 — mevcut video akışını ölçme ve açık profil değerlendirme katmanı.**

VisionReady, uygulamanızın zaten sahip olduğu video akışından yerel ölçüm alır. Belirttiğiniz zorunlu kuralları değerlendirir; ölçülemeyen değeri UNKNOWN olarak bırakır. TypeScript/ESM çekirdeği SSR ortamında yüklenebilir. Üretim bağımlılığı yoktur.

Bu alfanın tarayıcı kanıtı yalnız **sentetik Chromium** akışına aittir. Gerçek kamera, kamera izni, mobil cihaz, Firefox veya WebKit doğrulanmış değildir. OK, yalnız yapılandırılmış zorunlu kuralların geçtiği anlamına gelir; kameranın işe hazır veya görüntünün kalibre edilmiş olduğu anlamına gelmez.

[API ayrıntıları](docs/API.md) · [Doğrulama sınırı](docs/VALIDATION.md) · [Katkı](https://github.com/TosunDebug/vision-ready/blob/main/CONTRIBUTING.md) · [Güvenlik](https://github.com/TosunDebug/vision-ready/security/policy) · [English](README.md)

## Kurulum

Proje dizininde Node.js 22 veya üstüyle şu komutu çalıştırın.

```sh
npm install @tosundebug/vision-ready@alpha
```

Alfa sürümleri [`alpha` etiketiyle](https://www.npmjs.com/package/@tosundebug/vision-ready?activeTab=versions) yayımlanır. Sürüm arşivlerini [GitHub sürümleri sayfasında](https://github.com/TosunDebug/vision-ready/releases) da bulabilirsiniz.

## Sentetik demoyu çalıştırma

Node 22 veya üstü ve Git ile:

~~~sh
git clone --depth 1 https://github.com/TosunDebug/vision-ready.git
cd vision-ready
npm ci --ignore-scripts
npm test
npm run demo
~~~

Terminalde yazdırılan yerel adresi açın. Varsayılan port 4174'tür. Demo, bir canvas üzerinden yapay video akışı üretir. Kamera açmaz ve medya izni istemez. Sahneyi ve görünen eşikleri değiştirip ölçümü başlatabilir veya iptal edebilirsiniz.

Sentetik akışın sahibi demodur; işi bittiğinde kendi akışını durdurur. Kütüphane, kendisine verilen akışın track'lerini durdurmaz.

Belirli bir sürümü yerelde derlemek için sürüm etiketini klonlayıp arşivi yan dizindeki projenize kurun.

```sh
git clone --depth 1 --branch v0.1.0-alpha.4 https://github.com/TosunDebug/vision-ready.git
cd vision-ready
npm ci --ignore-scripts
npm pack
cd ../your-project
npm install ../vision-ready/tosundebug-vision-ready-0.1.0-alpha.4.tgz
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

Seçilen video track'inin kimliği her karede ve süre sonunda kontrol edilir. Herhangi bir video track'i için gelen addtrack veya removetrack olayı, liste eski hâline dönmüş olsa bile source_changed üretir. Yalnızca ses track'i olayları, video kaynağı değişmemişse gözlemi sonlandırmaz. Olay üretmeyen ve iki kontrol arasında geri alınan değişiklikler algılanmayabilir.

Ham piksel, video, ses, cihaz etiketi/kimliği veya stream nesnesi rapora konmaz. Üretim kodunda ağ, kayıt, telemetri veya konsola veri yazma yolu yoktur. Demo da yalnız yerel sentetik içerik kullanır.

MIT lisanslı bu alfa, mevcut akış için küçük bir ölçüm ve kural katmanıdır. Gerçek cihaz uyumu ve sahada kamera hazırlığı ayrı doğrulama gerektirir.

Video kare callback kaydı hata verirse gözlem `callback_failed` ve UNKNOWN ile tamamlanır, adaptöre ait kaynaklar temizlenir. Hata mesajı rapora yazılmaz.

## Ücretli tamamlayıcı

[Camera Compare](https://tools.webboss.com.tr/tr/tools/camera-compare) bu projeden ayrı, ücretli bir üründür. Tarayıcıda kare hızını, netliği ve karekod okuma uzaklığını ölç. Satış henüz açılmadı. Bu depo ücretsiz ve MIT lisanslı kalır.
