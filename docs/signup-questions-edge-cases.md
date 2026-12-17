# Anmeldefragen – mögliche Fehlerfälle

Gesammelt beim Bau der optionalen Anmeldefragen. Jeder Eintrag beschreibt den Fall
in einfachen Worten, wie wahrscheinlich er ist und wie aufwändig es wäre, ihn
abzufangen. Der Happy Path (Fragen vor der ersten Anmeldung gesetzt, alle Felder
ausgefüllt) ist umgesetzt, alles hier bewusst nicht.

## 1. Fragen ändern, nachdem Spieler beigetreten sind

Beim Speichern ersetzt der Server die komplette Fragenliste: alte Fragen werden gelöscht, neue angelegt. Bereits gespeicherte Antworten hängen an den alten Fragen und verschwinden mit ihnen, ohne Warnung an den Turnierleiter und ohne eine Möglichkeit, die verlorenen Antworten wiederherzustellen.

**Wahrscheinlichkeit:** Hoch. Turnierleiter formulieren Fragen oft erst nach den ersten Meldungen um, und die neue Funktion lädt direkt dazu ein, die Liste noch einmal anzupassen, wenn die erste Welle der Anmeldungen vorbei ist und man merkt, welche Angaben wirklich fehlen.

**Aufwand:** Mittel. Statt Löschen und Neuanlegen müsste das Speichern vorhandene Fragen anhand ihrer ID aktualisieren und nur wirklich entfernte löschen; das Formular müsste dafür die IDs mitschicken, der Server die Antworten umhängen und die Oberfläche den Unterschied zwischen neuer und bestehender Frage kennen.

## 2. Fragen hinzufügen, nachdem schon jemand beigetreten ist

Wer vor dem Hinzufügen der Fragen beigetreten ist, hat keine Antwort. Die Invariante gilt nur beim Anlegen eines Spielers, nicht rückwirkend, deshalb bleiben diese Spieler ohne Antwort im Turnier und sind von den neuen Fragen nicht betroffen, obwohl der Turnierleiter das erwarten könnte.

**Wahrscheinlichkeit:** Hoch. Gerade in der Setup-Phase werden Fragen oft erst ergänzt, wenn schon erste Namen auf der Teilnehmerliste stehen und der Turnierleiter merkt, welche Informationen für die Vorbereitung tatsächlich fehlen und abgefragt werden sollten.

**Aufwand:** Hoch. Es bräuchte einen Nachtrag-Dialog für betroffene Spieler, eine Serverprüfung beim Start des Turniers, eine Stelle in der Verwaltung, die offene Antworten sichtbar macht, und eine Regel, wie mit Spielern umgegangen wird, die den Nachtrag verweigern oder nicht mehr erreicht werden.

## 3. Leere oder nur aus Leerzeichen bestehende Antwort

Das Formular markiert die Felder als Pflichtfeld, der Server prüft aber nur, ob zu jeder Frage ein Schlüssel vorhanden ist. Ein einzelnes Leerzeichen oder ein unsichtbares Zeichen zählt damit als gültige Antwort und wird gespeichert, ohne dass jemand es bemerkt oder beanstandet.

**Wahrscheinlichkeit:** Mittel. Manche Spieler tippen aus Höflichkeit ein Leerzeichen oder einen Punkt, statt eine echte Antwort zu geben, besonders wenn die Frage unangenehm, unklar formuliert oder für sie schlicht nicht relevant ist und sie das Feld trotzdem ausfüllen müssen.

**Aufwand:** Klein. Eine Prüfung im Eingabeschema mit `min_length` nach dem Entfernen von Leerzeichen, eine Maximallänge für den Text und ein Hinweis im Formular würden genügen; die Datenbank bliebe unverändert und die bestehende Meldung könnte wiederverwendet werden.

## 4. Antwort für fremde oder unbekannte Frage

Der Server speichert nur Antworten zu Fragen des eigenen Turniers, ignoriert aber mitgeschickte IDs anderer Turniere oder bereits gelöschter Fragen still. Ein manipulierter Client kann so nutzlose Einträge mitsenden, ohne eine Fehlermeldung zu erhalten, und niemand sieht, dass etwas nicht zugeordnet wurde.

**Wahrscheinlichkeit:** Niedrig. Nur relevant bei manipulierten Anfragen oder bei einem sehr alten Browser-Tab, dessen Frage-IDs nach einer Änderung nicht mehr zur aktuellen Liste des Turniers passen und beim Absenden still ins Leere laufen.

**Aufwand:** Klein. Beim Schreiben müsste geprüft werden, ob jede übergebene ID zur aktuellen Fragenliste gehört, sonst mit einer klaren Fehlermeldung ablehnen; der Unique-Index schützt bereits vor doppelten Einträgen pro Frage und Spieler und deckt einen Teil des Falls ab.

## 5. Doppelte Antwort auf dieselbe Frage

Kommt dieselbe Frage-ID zweimal im Request, gewinnt still die letzte Antwort. Es entsteht kein Fehler und keine Warnung; ein Client mit doppelten Feldern merkt nicht, dass eine seiner Antworten verworfen wurde, und der Turnierleiter sieht nur eine der beiden Fassungen.

**Wahrscheinlichkeit:** Sehr niedrig. Das Formular sendet jede Frage genau einmal, Doppelte entstehen nur durch fehlerhafte Clients oder manuell gebaute Anfragen, die dieselbe ID mehrfach in die Liste schreiben, etwa beim Testen oder bei einem nachträglich zusammengebauten Aufruf.

**Aufwand:** Klein. Beim Einlesen auf Duplikate prüfen und mit einem Validierungsfehler antworten; zusätzlich schützt der Unique-Index die Datenbank bereits vor doppelten Zeilen für dieselbe Frage und denselben Spieler, sodass höchstens noch die Fehlermeldung fehlt.

## 6. Alter Frontend-Stand sendet keine Antworten

Ein zwischengespeichertes altes Frontend schickt beim Beitritt kein Antwortfeld. Sobald das Turnier Fragen hat, antwortet der Server mit Fehler 422, und der Nutzer sieht die bereits übersetzte Meldung, dass alle Anmeldefragen beantwortet werden müssen, ohne dass ihm die Felder angezeigt werden.

**Wahrscheinlichkeit:** Mittel direkt nach dem Deploy. Ein alter Browser-Tab bleibt oft tagelang offen und wird erst beim nächsten Beitritt benutzt, wenn das neue Bundle noch nicht geladen wurde und der Nutzer die neuen Felder daher nie zu Gesicht bekommt.

**Aufwand:** Klein. Die Meldung ist schon übersetzt; alternativ ein Cache-Busting beim Deploy, damit alte Bundles gar nicht mehr geladen werden und niemand auf die alte Oberfläche trifft, die von den Fragen noch nichts weiß und deshalb scheitern muss.

## 7. Fragen werden während der Anmeldung geändert

Jemand öffnet das Beitrittsformular, der Turnierleiter speichert neue Fragen, dann wird abgeschickt. Die IDs im Formular passen nicht mehr zur aktuellen Liste, der Server lehnt den Beitritt mit Fehler 422 ab, und der Spieler muss die Anmeldung von vorn beginnen.

**Wahrscheinlichkeit:** Niedrig. Erfordert eine gleichzeitige Änderung genau zwischen dem Laden und dem Absenden des Formulars, also ein Zusammenspiel zweier Personen innerhalb weniger Minuten, was bei einer typischen Anmeldung am Handy eher selten vorkommt.

**Aufwand:** Mittel. Ein erneutes Laden der Fragen vor dem Absenden oder eine freundliche Meldung "Fragen wurden geändert, bitte Formular neu laden" wäre nötig, samt neuem Zustand im Formular und einem Weg, die bereits getippten Antworten zu behalten.

## 8. Zwei gleichzeitige Anmeldungen und ein Fragen-Update

Speichern löscht Fragen, während ein Beitritt Antworten zu genau diesen Fragen einfügt. Unter PostgreSQL kann das in einem Fremdschlüsselfehler enden; SQLite ignoriert Fremdschlüssel hier ohnehin, sodass der Fehler nur in Produktion auftritt und dann als unbehandelter Serverfehler erscheint.

**Wahrscheinlichkeit:** Sehr niedrig. Braucht exakt gleichzeitige Aktionen von Turnierleiter und Spieler im selben Sekundenfenster, was bei der üblichen Nutzung mit Telefon und Laptop praktisch nicht vorkommt und durch die kurze Dauer der Transaktion zusätzlich unwahrscheinlich bleibt.

**Aufwand:** Mittel. Sperren der Fragen beim Lesen (`SELECT ... FOR UPDATE`) oder ein Update in place statt Löschen reduziert das Risiko deutlich, kostet aber zusätzliche Abfragen, eine längere Transaktion und Sorgfalt beim Rollback, damit die Sperre nicht hängen bleibt.

## 9. SQLite erzwingt die Kaskade nicht

In Tests und lokaler Entwicklung ist SQLite aktiv, dort werden Fremdschlüssel standardmäßig nicht geprüft. Beim Löschen von Fragen bleiben Antworten als Waisen zurück, die nur durch den Join in der Abfrage unsichtbar werden und in der Datenbank weiter Platz belegen und beim Zählen stören.

**Wahrscheinlichkeit:** Mittel lokal, null in Produktion, weil PostgreSQL die Kaskade prüft und die Zeilen mitlöscht. Fällt nur beim direkten Blick in die Datenbank auf oder wenn jemand Antworten ohne zugehörige Fragen zählt und sich über die Zahl wundert.

**Aufwand:** Klein. Ein `PRAGMA foreign_keys=ON` beim Verbindungsaufbau oder explizites Löschen der Antworten im Code würden die Lücke schließen, ohne die Produktion zu ändern und ohne zusätzliche Tabellen oder Abfragen; beides ist eine kleine, gut testbare Ergänzung an einer einzigen Stelle im Datenbankaufbau.

## 10. Antworten fehlen im Export

Der ZIP-Export und die PDFs enthalten weiterhin nur Namen, Punkte und Fotos. Wer Antworten für die Vorbereitung eines Turniers braucht, muss sie im Admin-Bereich des Turniers einzeln nachschlagen und von Hand übertragen, was bei vielen Spielern mühsam und fehleranfällig ist.

**Wahrscheinlichkeit:** Mittel. Turnierleiter erwarten früher oder später, dass alles Turnierbezogene im Export steckt, besonders wenn sie die Daten an einen Co-Organisator oder an die Location weitergeben wollen und dafür eine einzige Datei brauchen.

**Aufwand:** Mittel. Export um eine CSV oder ein PDF je Frage erweitern, inklusive Umgang mit fehlenden Antworten und einer festen Spaltenreihenfolge, die zur Fragenliste passt; dazu kommt die Frage, ob alle Antworten in eine Datei oder je Frage eine eigene Tabelle gehören.

## 11. Unbegrenzt viele Fragen und beliebig lange Antworten

Es gibt keine Obergrenze für die Anzahl der Fragen und keine Längenbegrenzung der Antworten. Ein Turnierleiter kann versehentlich 50 Fragen anlegen, ein Spieler einen sehr langen Text absenden, der die Anzeige sprengt und die Übersicht in der Verwaltung unbrauchbar macht.

**Wahrscheinlichkeit:** Niedrig. Die Oberfläche macht es unbequem, viele Fragen anzulegen, aber nichts verhindert es, und ein einzelnes langes Copy-Paste reicht für eine unleserliche Antwort, die in der Popover-Ansicht nur noch als Wand aus Text erscheint.

**Aufwand:** Klein. Eine Obergrenze im Schema für Fragen, etwa zehn, und eine Maximallänge für Antworten, plus ein sichtbarer Hinweis im Formular und eine passende Fehlermeldung, würden reichen, ohne die bestehenden Daten anzutasten.

## 12. Antworten werden nur Turnierleitern gezeigt

Sysadmin, Team und Bereichsleitung sehen Antworten im Admin-Bereich; Spieler sehen ihre eigenen Antworten nirgends. Wer sich vertippt hat, kann das nicht selbst korrigieren und muss beim Turnierleiter nachfragen, statt die Antwort selbst zu berichtigen.

**Wahrscheinlichkeit:** Mittel. Tippfehler passieren, und Spieler fragen dann beim Turnierleiter nach einer Korrektur, was bei einem laufenden Turnier zusätzlichen Aufwand und Verzögerung erzeugt, besonders kurz vor dem ersten Draft, wenn alle gleichzeitig ankommen.

**Aufwand:** Mittel. Eine eigene Ansicht für die eigenen Antworten samt Bearbeiten-Endpunkt wäre nötig; die Invariante bliebe gewahrt, weil die Antworten schon vor dem Beitritt vollständig sind und beim Bearbeiten nur der Text ersetzt würde, nicht die Zugehörigkeit zur Frage.

## 13. Testdaten umgehen die Invariante

Die Route für Test-Turniere legt Spieler direkt per ORM an, ohne den gemeinsamen Anmeldeweg. Hätte ein solches Turnier Fragen, entstünden Spieler ohne Antworten, und die Invariante wäre in der Datenbank verletzt, ohne dass eine Prüfung das bemerkt oder einen Fehler meldet.

**Wahrscheinlichkeit:** Sehr niedrig. Test-Turniere werden frisch erzeugt, ohne Fragen; nur manuelles Nachrüsten von Fragen in einem Test-Turnier würde den Fall auslösen, und solche Turniere sind ohnehin flüchtig und werden nach dem Testen wieder verworfen oder neu gebaut.

**Aufwand:** Klein. Im Testdatengenerator entweder keine Fragen zulassen oder Platzhalterantworten mitschreiben; beides ist eine kleine Ergänzung an einer einzigen Stelle, die niemanden im normalen Betrieb betrifft und leicht zu testen ist.

## 14. Gäste und Konten teilen sich dieselbe Prüfung

Gast-Anmeldung, Konto-Anmeldung, Ein-Klick-Beitritt und Join-Code laufen alle durch dieselbe Funktion. Ein neuer Anmeldeweg, der sie nicht nutzt, umgeht die Invariante unbemerkt und fällt erst auf, wenn jemand ohne Antwort im Turnier steht und der Turnierleiter die Daten braucht.

**Wahrscheinlichkeit:** Niedrig. Betrifft nur künftige Änderungen am Code, nicht den heutigen Betrieb; ein neuer Weg entsteht selten und wird meist vom bestehenden Code abgeleitet, sodass die gemeinsame Funktion fast immer im Spiel bleibt.

**Aufwand:** Klein. Ein Kommentar an der Funktion und ein Test, der neue Routen mit Spieler-Erzeugung auffordert, den gemeinsamen Weg zu benutzen, würden genügen; beides kostet nur wenige Zeilen und verhindert die stille Umgehung.

## 15. Fragen sind über den Join-Code öffentlich

Wer einen Join-Code oder Join-Link kennt, sieht die Fragen ohne Anmeldung. Das ist gewollt, weil sonst niemand antworten könnte, kann aber verraten, welche Daten das Turnier abfragt, etwa Allergien oder Erfahrungslevel, und damit Rückschlüsse auf die Teilnehmer erlauben.

**Wahrscheinlichkeit:** Mittel. Join-Codes werden geteilt, und der Abruf ist ein einfacher GET ohne Token; jeder mit dem Code kann die Fragen lesen, auch ohne beizutreten, und der Code landet schnell in Chatgruppen oder auf einem Screenshot.

**Aufwand:** Klein. Fragen erst nach erfolgreicher Anmeldung zeigen oder den Abruf auf den Join-Link beschränken; beides kostet Komfort beim Beitritt und macht die Anmeldung umständlicher, weil niemand die Fragen vor dem Ausfüllen kennt.
