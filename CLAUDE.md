# Arbeitsweise

- Branches heißen nach dem Inhalt in kebab-case und enden mit der Nummer des Issues: `fingerprint-fix-#65`. Das gilt auch in Cloud-Sitzungen, die einen anderen Namen vorgeben. In der Shell den Namen in Anführungszeichen setzen. Gibt es noch kein Issue, zuerst eines anlegen.
- Nach `main` geht es nur über einen Pull Request und erst nach dem Okay des Besitzers. Zusammengeführt wird, wenn alle Checks grün sind.
- GitHub Actions sparsam nutzen. Einen Pull Request erst öffnen, wenn der Stand fertig ist: Alle Tests, Lint und der Bau, soweit vorhanden, sind in der eigenen Umgebung grün, sichtbare Änderungen sind angesehen. Rote Läufe zuerst in der eigenen Umgebung nachstellen, nicht auf Verdacht neu pushen.
