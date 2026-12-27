CENY PALIWA — INTEGRACJA GOV.PL (WERSJA 2)

Co zawiera:
- src/pages/index.astro — aktualna strona z dwoma wyświetlaczami dziś/jutro i odczytem JSON API.
- cloudflare-worker/index.js — Cloudflare Worker: pobieranie komunikatów gov.pl, zapis do D1, publiczne API.
- cloudflare-worker/schema.sql — tabela historii cen.
- cloudflare-worker/wrangler.toml — konfiguracja Workera, D1 i harmonogramu.

WAŻNE PRZED WDROŻENIEM
1. W pliku src/pages/index.astro znajdź:
   const PRICES_API = "https://USTAW-ADRES-WORKERA.workers.dev/api/prices";
2. Po wdrożeniu Workera zmień ten adres na prawdziwy adres Worker URL.
3. Nie publikuj tokena ADMIN_TOKEN w plikach strony ani repozytorium.

KROKI WDROŻENIA (folder cloudflare-worker)
1. Otwórz CMD w folderze cloudflare-worker.
2. Zaloguj Wrangler:
   npx wrangler login
3. Wykonaj schemat D1:
   npx wrangler d1 execute ceny-paliwa-db --remote --file=./schema.sql
4. Ustaw tajny token do ręcznego uruchomienia synchronizacji:
   npx wrangler secret put ADMIN_TOKEN
   Wymyśl długi, losowy token i zachowaj go prywatnie.
5. Wdróż Worker:
   npx wrangler deploy

Po wdrożeniu sprawdź w przeglądarce:
   https://NAZWA-WORKERA.TWOJ-SUBDOMAIN.workers.dev/health
   https://NAZWA-WORKERA.TWOJ-SUBDOMAIN.workers.dev/api/prices

Pierwsza synchronizacja (z CMD; zastąp URL i TOKEN swoimi wartościami):
   curl -X POST "https://NAZWA-WORKERA.TWOJ-SUBDOMAIN.workers.dev/admin/sync" -H "Authorization: Bearer TWOJ_TOKEN"

HARMONOGRAM
Cloudflare Cron Triggers działają w UTC. Konfiguracja uruchamia synchronizację:
- codziennie o 05:00 UTC (rano w Polsce),
- co 30 minut w godzinach 11:00–17:00 UTC (popołudniowe okno publikacji).
W praktyce obejmuje to okolice 14:00 czasu polskiego zarówno zimą, jak i latem.
Po zmianie harmonogramu Cloudflare może potrzebować kilku minut na propagację.

JAK DZIAŁA DZIŚ/JUTRO
Worker zapisuje każdy nowy komunikat z jego zakresem dat. API pyta bazę osobno o datę dzisiejszą i jutrzejszą w strefie Europe/Warsaw. Dzięki temu komunikat obejmujący np. kilka dni może zasilać oba wyświetlacze.
LPG nie jest pobierane z tego zestawu komunikatów.
Jeśli nie ma jeszcze danych dla danego dnia, strona pokazuje kreskę, a nie zgaduje ceny.

OGRANICZENIA I TESTY
- Parser opiera się na tytułach i treści komunikatów gov.pl. Przed produkcyjnym użyciem trzeba sprawdzić pierwszy rzeczywisty odczyt i logi Workera.
- Worker nie zastępuje walidacji redakcyjnej; przy zmianie układu strony gov.pl parser może wymagać aktualizacji.
- Każdy komunikat jest zapisywany tylko raz (unikalny source_url).
- Publiczne API jest tylko do odczytu. Ręczna synchronizacja wymaga ADMIN_TOKEN.
