# contest@ levelek → beléptető

A havi klub lemondásai három úton jutnak a rendszerbe:

1. **Lemondó link** a visszaigazoló levélben (elsődleges): `/api/club-cancel`.
2. **Email a contest@ címre**: a cPanel továbbítja a `slampoetrybudapest@gmail.com` fiókba, ott a
   „Jelentkezések” címkét kapja. A `Code.gs` Apps Script naponta kétszer (8 és 16 óra körül), de csak futó jelentkezési időszakban (a nyitástól a klubest kezdetéig) átadja a weboldalnak
   (`/api/contest-mail`).
   - Egyértelmű lemondás, amelynek feladója pontosan egy élő jelentkezéssel szerepel: a rendszer automatikusan rögzíti, és visszaigazoló levelet küld.
   - Minden más: a beléptető „Ellenőrizendő levelek” listájára kerül.
3. **Kézzel a beléptetőben** (`/admin` → Beléptetés → „Lemondta”).

Lemondás után a várólista automatikusan frissül: a következő ember bekerül, és emailt kap.

## Szabályok (a klub Facebook-eseményének leírása szerint)

- A helyekre jelentkezési sorrendben lehet bekerülni: versenyre 16, open micre 6 hely van. A létszám a Studióban, a Jelentkezések beállításainál módosítható.
- Lemondási határidő: a klub előtt 2 nappal, este 8-ig. A rendszer ezt a „Klubest kezdete” mezőből számolja.
- Aki ezután mond le, vagy lemondás nélkül nem jön el, a következő klubestre nem nevezhet.
  - A jelentkezését a rendszer rögzíti, de felfüggeszti.
  - A beléptetőben a „Mégis nevezhet” gombbal oldható fel; ilyenkor a várólista végére kerül.

## Állapot (2026-12-02)

A beállítás kész:
- **cPanel:** a contest@ továbbít a slampoetrybudapest@gmail.com címre is.
- **Gmail:** a szűrő a „Jelentkezések” címke alá teszi a leveleket, kiveszi őket a beérkezett levelek közül, és soha nem küldi spambe.
- **Apps Script:** az „SPM contest-levelek → beléptető” projekt a slampoetrybudapest fiókban fut. 2026-12-02 óta naponta kétszer fut, 8–9 és 16–17 óra között (budapesti idő szerint; korábban 10 percenként futott). A weboldalnak csak akkor szól, ha valamelyik havi klub jelentkezése éppen fut: az időszakokat a Jelentkezések beállításaiból olvassa (nyilvános Sanity CDN-lekérdezés, nem fogy tőle a havi API-keret), így új évadnál sem kell a kódhoz nyúlni. Ha az ütemezés nem olvasható (például ha a dataset privát lesz), biztonságból mindig lefut.
- A jelentkezés előtt írt levél nem mondhat le automatikusan egy újabb jelentkezést, az ilyen levél az ellenőrizendők közé kerül. Az élő kód megegyezik a `Code.gs` fájllal, és az időzítőt is az `installTrigger` állította be.
- A lemondás késői voltát a levél küldési ideje dönti el, nem a feldolgozásé.
- **Vercel:** a `CONTEST_MAIL_SECRET` be van állítva.

## Beállítás (egyszer)

1. **cPanel** (`server11.megacp.com:2083`), Email → Forwarders: add hozzá a `contest@slampoetry.hu` → `slampoetrybudapest@gmail.com` továbbítást. A meglévő továbbítókat ne töröld.
2. **Gmail** (`slampoetrybudapest@gmail.com`):
   - Hozz létre egy „Jelentkezések” címkét.
   - Hozz létre egy szűrőt a `to:contest@slampoetry.hu` feltételre, két művelettel: a levél kapja meg a címkét, és kerülje ki a beérkező leveleket.
3. **Titkos kulcs:** generálj egy hosszú, véletlenszerű kulcsot, például ezzel:
   ```bash
   openssl rand -hex 32
   ```
   - **Vercelben:** Project → Settings → Environment Variables → `CONTEST_MAIL_SECRET` (Production), majd Redeploy.
   - **Az Apps Scriptben:** Projektbeállítások → Szkripttulajdonságok → `CONTEST_MAIL_SECRET`, ugyanazzal az értékkel.
4. **Apps Script** (script.google.com, a `slampoetrybudapest@gmail.com` fiókkal):
   - Hozz létre egy új projektet, és másold be a `Code.gs` tartalmát.
   - Futtasd egyszer a `syncContestMail` függvényt, és engedélyezd a Gmail- és a hálózati hozzáférést.
   - Futtasd egyszer az `installTrigger` függvényt is: ez beállítja a napi kétszeri (8 és 16 óra körüli) automatikus futást.
5. **Lemondó link kulcsa** (ajánlott): a Vercelben állíts be egy `CLUB_CANCEL_SECRET` értéket. Ha nincs megadva, a rendszer a `PRESS_UNSUB_SECRET` értékét használja.

## Adatvédelem

A levelek szövegét nem tároljuk, mert a Sanity-adatkészlet jelenleg nyilvános. A rendszer csak ezeket menti:
- a feladó címét és nevét,
- az érkezés idejét,
- a levél Gmail-linkjét (ez csak bejelentkezve nyitható meg).
