# 🎬 FilmAI

Własna aplikacja „zdjęcie → wideo AI”: wgrywasz zdjęcie, opisujesz ruch, klikasz **Generuj**.
Wideo robi [OpenRouter Video API](https://openrouter.ai/docs/cookbook/video-generation/image-to-video.md),
domyślnie model **Happy Wan** (`alibaba/happywan`). Na liście są też wszystkie inne modele OpenRouter, które przyjmują zdjęcie startowe.
Płacisz tylko za to, co wygenerujesz (Happy Wan: ok. 0,10 $ za sekundę w 720p, aktualny cennik jest na openrouter.ai).

## Uruchomienie

```bash
cd filmai
npm install
OPENROUTER_API_KEY=sk-or-... npm start   # http://localhost:3100
```

| Zmienna | Domyślnie | Opis |
|---|---|---|
| `OPENROUTER_API_KEY` | – | klucz z openrouter.ai/keys (wymagany, zostaje tylko na serwerze) |
| `FILMAI_MODEL` | `alibaba/happywan` | model wybrany na starcie |
| `PORT` | `3100` | port |
| `FILMAI_DATA_DIR` | `filmai/data` | historia zadań i pobrane pliki MP4 |

Na telefonie otwórz adres aplikacji i wybierz „Dodaj do ekranu głównego”. Ma ikonę i działa jak apka.

## Jak to działa
1. `POST /api/generate` wysyła zdjęcie (jako data URL w `frame_images`, `first_frame`) i opis do `POST /api/v1/videos`.
2. Strona co 5 s odpytuje `GET /api/jobs/:id`, a serwer sprawdza `polling_url` w OpenRouter.
3. Gdy wideo jest gotowe, serwer pobiera MP4 do `data/videos/` i pokazuje je w odtwarzaczu oraz w historii.

Testy (z udawanym OpenRouterem, bez wydawania kredytów): `npm test`.

> Aplikacja nie ma logowania. Jeśli wystawisz ją publicznie, każdy z linkiem może generować na Twój koszt,
> więc wystaw ją za hasłem albo uruchamiaj tylko lokalnie.
