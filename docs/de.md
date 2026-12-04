# AWS: SNS, SQS und Lambda

Sende Nachrichten aus deinen Gladys-Szenen an Amazon Web Services: auf einem **SNS**-Thema veröffentlichen (das an E-Mail, SMS, mobile Push-Nachrichten, HTTPS, weitere Warteschlangen… weiterleitet), an eine **SQS**-Warteschlange senden oder eine **Lambda**-Funktion aufrufen. Wie die Benachrichtigungsplattform `aws` von Home Assistant, aber mit Tageslimit und nur zu den Zielen, die du einrichtest.

> Developed without the hardware: feedback welcome. Ohne echtes AWS-Konto entwickelt: Diese Integration wurde gegen moto getestet, einen Server, der AWS nachahmt (Signaturen, IAM-Richtlinien, Zustellung von SNS an SQS). Sag uns auf [GitHub](https://github.com/guim31/gladys-aws/issues), wie sie bei dir funktioniert.

## Was du bekommst

- **Ein Gerät pro Ziel**, zu finden unter Entdecken: Nachrichten der letzten 24 Stunden, letztes Ergebnis, Datum des letzten erfolgreichen Versands.
- Drei Szenenaktionen: **Auf einem AWS-SNS-Thema veröffentlichen** (Nachricht, Betreff, Attribute), **An eine AWS-SQS-Warteschlange senden** (Text, Attribute, FIFO-Gruppe und -Deduplizierung), **Eine AWS-Lambda-Funktion aufrufen** (JSON-Nutzdaten, standardmäßig asynchron).
- Der Szenenauslöser **AWS-Nachricht nicht gesendet**, gefiltert nach Ziel und Grund, um auf eine andere Integration auszuweichen.
- Das Dashboard-Widget **AWS**: Nachrichten in 24 Stunden gegen das Tageslimit, das letzte Ergebnis jedes Ziels und eine Schaltfläche **Nachricht senden**, die ein kurzes Formular öffnet.
- Die Schaltfläche **Konfiguration prüfen**: prüft den Zugriffsschlüssel und jedes Ziel, ohne etwas zu senden.

## Voraussetzungen

- Gladys 5.2.0 oder neuer, mit Internetzugang: Jeder Aufruf geht an die AWS-Endpunkte der Region (`sns.<region>.amazonaws.com`…).
- Ein AWS-Konto und die zu erreichenden Themen, Warteschlangen oder Funktionen. AWS berechnet jede Nachricht: SNS-Veröffentlichungen und -Zustellungen, SQS-Anfragen, Lambda-Aufrufe (siehe die Preise jedes Dienstes; das kostenlose Kontingent deckt eine Nutzung zu Hause ab).

## Konfiguration

1. Öffne in der AWS-Konsole **IAM**, erstelle einen **Benutzer** für Gladys (ohne Konsolenzugriff) und hänge ihm **nur** die Richtlinie unten an, mit den ARNs deiner Ziele.
2. Erstelle im Benutzer einen **Zugriffsschlüssel** („Anwendung, die außerhalb von AWS ausgeführt wird“). AWS zeigt sein **Geheimnis** nur einmal: Kopiere es.
3. Wähle in Gladys die **Region** und fülle **Zugriffsschlüssel-ID** (sie beginnt mit `AKIA`) und **Geheimer Zugriffsschlüssel** aus.
4. Fülle bis zu fünf **Ziele** aus, jedes mit einem Namen (in Gladys angezeigt; leer: der Name der Ressource) und dem, was du aus AWS einfügst:
   - ein SNS-Thema: seine ARN, `arn:aws:sns:eu-west-3:123456789012:alerts` (Standard oder `.fifo`);
   - eine SQS-Warteschlange: ihre URL, `https://sqs.eu-west-3.amazonaws.com/123456789012/events`, oder ihre ARN;
   - eine Lambda-Funktion: ihre ARN oder ihr Name (in der Region der Konfiguration), mit optionalem Alias, `notify:prod`.
5. **Tageslimit an Nachrichten** (standardmäßig 200, 1 bis 10 000): höchstens so viele Nachrichten in beliebigen 24 Stunden, alle Ziele zusammen. Darüber wird nichts gesendet und die Aktion schlägt rot fehl.
6. **Sprache der Texte der Integration** wählt die Sprache der Namen und Zustände der Geräte und der Meldungen der Aktionen (standardmäßig Französisch).
7. **Konfiguration prüfen**: Der Schlüssel wird von STS geprüft (keine Berechtigung nötig), dann jedes Ziel mit einem nur lesenden Aufruf.

Der Verbindungsstatus wird rot, wenn der Schlüssel fehlt oder fehlerhaft ist, wenn AWS ihn ablehnt (oder die Uhr von Gladys für falsch hält), wenn kein Ziel eingegeben ist oder wenn ein Ziel weder Thema noch Warteschlange noch Funktion ist.

### Die IAM-Richtlinie

Geringste Rechte: Der Schlüssel kann nur auf deinen Zielen veröffentlichen, senden oder aufrufen und ihre Existenz für **Konfiguration prüfen** lesen. Ersetze die ARNs durch deine und entferne die Blöcke, die du nicht brauchst.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["sns:Publish", "sns:GetTopicAttributes"],
      "Resource": "arn:aws:sns:eu-west-3:123456789012:alerts"
    },
    {
      "Effect": "Allow",
      "Action": ["sqs:SendMessage", "sqs:GetQueueAttributes"],
      "Resource": "arn:aws:sqs:eu-west-3:123456789012:events"
    },
    {
      "Effect": "Allow",
      "Action": "lambda:InvokeFunction",
      "Resource": [
        "arn:aws:lambda:eu-west-3:123456789012:function:notify",
        "arn:aws:lambda:eu-west-3:123456789012:function:notify:*"
      ]
    }
  ]
}
```

Ein verschlüsseltes (KMS) Thema oder eine verschlüsselte Warteschlange braucht zusätzlich `kms:GenerateDataKey` und `kms:Decrypt` auf ihrem Schlüssel.

## Die Ziele in Gladys

Füge die Ziele unter **Integrationen → AWS → Entdecken** hinzu. Jedes hat drei Funktionen: **Nachrichten in 24 h**, **Letztes Ergebnis** (Gesendet oder der Grund des Fehlers) und **Letzter erfolgreicher Versand**. Die Szenenaktionen und der Auslöser listen die hier hinzugefügten Ziele.

## Szenen

- **Auf einem AWS-SNS-Thema veröffentlichen**: Die Nachricht ist Pflicht. Der Betreff dient E-Mail-Abonnements (ohne Akzente, 99 Zeichen). Attribute sind ein JSON-Objekt aus Texten oder Zahlen, `{"room": "kitchen", "level": 2}`, nutzbar in den Filterrichtlinien der Abonnements. Ein FIFO-Thema erhält die Nachrichtengruppen-ID (leer: `gladys`) und für jede Nachricht eine neue Deduplizierungs-ID.
- **An eine AWS-SQS-Warteschlange senden**: Der Text wird unverändert gesendet (Text oder JSON), mit denselben Attributen. Eine FIFO-Warteschlange erhält die Nachrichtengruppen-ID (leer: `gladys`) und die Deduplizierungs-ID (leer: jedes Mal eine neue, damit jede Nachricht durchgeht).
- **Eine AWS-Lambda-Funktion aufrufen**: Die Nutzdaten sind dein JSON oder `{"message": "…"}` um einfachen Text, `{}` wenn leer. **Asynchron (Event)** kehrt sofort zurück; **Auf die Antwort warten (RequestResponse)** wartet bis zu 25 Sekunden und schlägt rot fehl, wenn die Funktion fehlschlägt.
- **AWS-Nachricht nicht gesendet** löst höchstens einmal pro Ziel und Grund alle 15 Minuten aus, mit den Variablen Ziel, Grund und Fehler.

Die Werte von Gladys-Variablen können wie in jeder Szenenaktion in jedes Textfeld geschrieben werden.

## Dashboard

Füge das Widget **AWS** hinzu: die Nachrichten in 24 Stunden gegen das Tageslimit (orange ab 80 %, rot am Limit), eine Zeile pro Ziel mit seinem letzten Ergebnis und **Nachricht senden**, das den Text an das gewählte Ziel sendet (auf einem Thema veröffentlicht, an eine Warteschlange gesendet oder als Nutzdaten einer asynchron aufgerufenen Funktion). Beide Blöcke lassen sich in den Einstellungen des Widgets ausblenden.

## Grenzen

- **Eine Nachricht wird nie zweimal gesendet.** Ein Versuch, keine automatische Wiederholung: Eine Nachricht, die abgeschickt sein könnte (Zeitüberschreitung, Fehler 5xx von AWS), wird nicht erneut gesendet und bleibt im Tageslimit gezählt. Eine Ablehnung, die AWS mit einem 4xx beantwortet (Schlüssel, Berechtigung, unbekanntes Ziel…), wird nicht gezählt.
- Das Tageslimit gilt für gleitende 24 Stunden, alle Ziele zusammen, und bleibt in `/data` über Neustarts erhalten.
- Nur die Ziele der Konfiguration sind erreichbar: Eine Szene kann keine freie ARN schreiben.
- Nur dauerhafte Schlüssel eines IAM-Benutzers: temporäre Schlüssel (`ASIA…`, mit Sitzungstoken), IAM-Rollen und AWS SSO werden nicht unterstützt. Die AWS-Regionen in China werden nicht angeboten.
- Eine synchrone Lambda-Funktion antwortet innerhalb von 25 Sekunden, sonst schlägt die Aktion fehl (die Funktion kann weiterlaufen).
- Die Integration sendet, sie liest nie: kein Abonnement eines Themas, kein Lesen einer Warteschlange.

## Fehlerbehebung

- **AWS hat den Zugriffsschlüssel abgelehnt**: Füge ID und Geheimnis erneut ein; ein in IAM gelöschter oder deaktivierter Schlüssel wird ebenfalls abgelehnt.
- **AWS hält die Uhr von Gladys für falsch**: AWS lehnt eine Anfrage ab, die um mehr als 5 Minuten abweicht; stelle die Uhrzeit des Rechners (NTP).
- **Von der IAM-Richtlinie nicht erlaubt**: Die Richtlinie des Benutzers deckt diese Aktion auf dieser ARN nicht ab (siehe die Richtlinie oben).
- **AWS kennt dieses Ziel nicht**: Prüfe die ARN oder URL und die Region einer mit Namen angegebenen Funktion.
- **Tageslimit erreicht**: Warte, bis die ältesten Nachrichten aus den 24 Stunden fallen, oder erhöhe das Limit.
- Setze `LOG_LEVEL=debug` im Container, um jede gesendete Nachricht zu sehen.

## Danksagung

Nicht mit Amazon Web Services verbunden. AWS, Amazon SNS, Amazon SQS und AWS Lambda sind Marken von Amazon.com, Inc. oder seinen Tochtergesellschaften. Die Signatur Version 4 ist nach der AWS-Dokumentation geschrieben. Getestet mit [moto](https://github.com/getmoto/moto) (Apache 2.0). Inspiriert von der Integration `aws` von [Home Assistant](https://www.home-assistant.io/integrations/aws/) (Apache 2.0) und von [gladys-amazon-ses](https://github.com/LM1LC3N7/gladys-amazon-ses). Melde ein Problem auf [GitHub](https://github.com/guim31/gladys-aws/issues).
