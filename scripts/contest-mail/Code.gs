/**
 * Slam Poetry havi klub – contest@ levelek átadása a weboldalnak.
 *
 * A slampoetrybudapest@gmail.com fiók Google Apps Script projektjében fut (script.google.com).
 * Naponta kétszer (8 és 16 óra körül) átnézi a „Jelentkezések” címkéjű (a contest@ címről továbbított) leveleket,
 * és az újakat elküldi a https://slampoetry.hu/api/contest-mail végpontnak. A weboldal
 * dönti el, mi lemondás: az egyértelműeket rögzíti, a többit a beléptető
 * „Ellenőrizendő levelek” listájára teszi.
 *
 * Beállítás: lásd README.md ebben a mappában. A titkos kulcsot a Projektbeállítások →
 * Szkripttulajdonságok alatt kell megadni CONTEST_MAIL_SECRET néven, NEM ide a kódba.
 */

var ENDPOINT = 'https://slampoetry.hu/api/contest-mail';
var LABEL = 'Jelentkezések';
var OVERLAP_MS = 60 * 60 * 1000; // átfedés, hogy egy késve megjelenő levél se maradjon ki
var FIRST_RUN_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;

function syncContestMail() {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('CONTEST_MAIL_SECRET');
  if (!secret) throw new Error('Hiányzik a CONTEST_MAIL_SECRET szkripttulajdonság.');
  var label = GmailApp.getUserLabelByName(LABEL);
  if (!label) throw new Error('Nincs „' + LABEL + '” címke a Gmailben.');

  var startedAt = Date.now();
  var lastRun = Number(props.getProperty('LAST_RUN') || 0);
  var since = lastRun ? lastRun - OVERLAP_MS : startedAt - FIRST_RUN_LOOKBACK_MS;

  var messages = [];
  var threads = label.getThreads(0, 50);
  for (var i = 0; i < threads.length; i++) {
    var thread = threads[i];
    if (thread.getLastMessageDate().getTime() < since) continue;
    var list = thread.getMessages();
    for (var j = 0; j < list.length; j++) {
      var m = list[j];
      if (m.getDate().getTime() < since) continue;
      messages.push({
        id: m.getId(),
        from: m.getFrom(),
        subject: m.getSubject(),
        body: (m.getPlainBody() || '').slice(0, 20000),
        date: m.getDate().toISOString(),
        threadUrl: thread.getPermalink(),
      });
    }
  }

  // Legfeljebb 50 levél hívásonként.
  for (var k = 0; k < messages.length; k += 50) {
    var res = UrlFetchApp.fetch(ENDPOINT, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + secret },
      payload: JSON.stringify({ messages: messages.slice(k, k + 50) }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) {
      throw new Error('A weboldal hibát adott (' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 300));
    }
  }
  // Üres futásnál is szól a weboldalnak: így a beléptetőben kézzel rögzített lemondások
  // után is bekerül a várólistás.
  if (!messages.length) {
    UrlFetchApp.fetch(ENDPOINT, {
      method: 'post', contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + secret },
      payload: JSON.stringify({ messages: [] }), muteHttpExceptions: true,
    });
  }
  props.setProperty('LAST_RUN', String(startedAt));
  Logger.log(messages.length + ' levél átadva.');
}

// Budapesti idő szerint ekkor fut (a Google az adott órán belül indítja). A 16 órás futás még a
// 19 órás klubkezdés előtt beengedi a várólistást, ha valaki a klub napján mond le.
var RUN_HOURS = [8, 16];

/** Egyszer kell lefuttatni: törli a korábbi időzítőket, és beállítja a napi kétszeri futást. */
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncContestMail') ScriptApp.deleteTrigger(t);
  });
  RUN_HOURS.forEach(function (hour) {
    ScriptApp.newTrigger('syncContestMail').timeBased().atHour(hour).everyDays(1).inTimezone('Europe/Budapest').create();
  });
}
