// DriftLab pour Windows : un seul fichier, sans installation.
//
// Le jeu (le contenu de dist/) est collé à la fin de ce programme sous forme d'archive zip, comme le font les jeux LÖVE. Au double-clic, le programme
// sert ces fichiers à lui-même, sur cet ordinateur seulement, et ouvre le jeu dans une fenêtre sans barre d'adresse avec le moteur d'Edge (présent sur
// tous les Windows 10 et 11) ou de Chrome. On garde ainsi tout ce que le jeu demande : carte graphique, manette, et moteur du volant à retour de force.
package main

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"
)

//go:embed icone.png
var icon []byte

// L'adresse ne change jamais : les voitures, les réglages et le volant enregistrés par le jeu y sont attachés.
const firstPort = 47810
const hello = "driftlab-windows"

var (
	live   atomic.Int32 // fenêtres du jeu ouvertes
	opened atomic.Bool  // au moins une fenêtre s'est ouverte
	last   atomic.Int64 // dernière fermeture (ms)
)

func main() {
	home := dataDir()
	if f, err := os.Create(filepath.Join(home, "journal.txt")); err == nil {
		log.SetOutput(f)
		defer f.Close()
	}
	game, err := openGame()
	if err != nil {
		log.Println("jeu introuvable :", err)
		tell("Le jeu n’est pas dans ce programme.\n\nTélécharge DriftLab.exe de nouveau, ou refais-le avec « Creer la version Windows ».")
		os.Exit(1)
	}
	ls, port, running := listen()
	url := fmt.Sprintf("http://localhost:%d/", port)
	if running {
		log.Println("déjà ouvert : nouvelle fenêtre")
		if _, err := show(url, home); err != nil {
			tell(err.Error())
		}
		return
	}
	if len(ls) == 0 {
		tell("Impossible de démarrer : un autre programme occupe la place de DriftLab. Redémarre l’ordinateur, puis réessaie.")
		os.Exit(1)
	}
	srv := &http.Server{Handler: handler(game, port), ReadHeaderTimeout: 10 * time.Second}
	for _, l := range ls {
		go func(l net.Listener) { log.Println("arrêt :", srv.Serve(l)) }(l)
	}
	log.Println("prêt sur", url)
	gone, err := show(url, home)
	if err != nil {
		log.Println("fenêtre :", err)
		tell(err.Error())
		os.Exit(1)
	}
	wait(gone)
	log.Println("fermé")
}

// Dossier des sauvegardes : %LOCALAPPDATA%\DriftLab.
func dataDir() string {
	base, err := os.UserCacheDir()
	if err != nil {
		base = os.TempDir()
	}
	d := filepath.Join(base, "DriftLab")
	_ = os.MkdirAll(d, 0o755)
	return d
}

// Le jeu : collé à la fin du programme, sinon dans un dossier « jeu » à côté de lui.
func openGame() (fs.FS, error) {
	self, err := os.Executable()
	if err != nil {
		return nil, err
	}
	if f, err := os.Open(self); err == nil {
		if st, err := f.Stat(); err == nil {
			if z, err := zip.NewReader(f, st.Size()); err == nil {
				if _, err := fs.Stat(z, "index.html"); err == nil {
					return z, nil
				}
			}
		}
		f.Close()
	}
	d := os.DirFS(filepath.Join(filepath.Dir(self), "jeu"))
	if _, err := fs.Stat(d, "index.html"); err != nil {
		return nil, err
	}
	return d, nil
}

// Écoute sur cet ordinateur seulement : rien n'est visible du réseau, donc pas de question du pare-feu.
func listen() (ls []net.Listener, port int, running bool) {
	for port = firstPort; port < firstPort+8; port++ {
		four, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", port))
		if err != nil {
			if ours(port) {
				return nil, port, true
			}
			continue
		}
		ls = append(ls, four)
		if six, err := net.Listen("tcp6", fmt.Sprintf("[::1]:%d", port)); err == nil {
			ls = append(ls, six)
		}
		return ls, port, false
	}
	return nil, firstPort, false
}

func ours(port int) bool {
	c := http.Client{Timeout: 700 * time.Millisecond}
	r, err := c.Get(fmt.Sprintf("http://127.0.0.1:%d/_bonjour", port))
	if err != nil {
		return false
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 64))
	return string(b) == hello
}

// Types des fichiers. Ceux de Windows viennent du registre, où d'autres logiciels les abîment : un « .js » annoncé en texte simple empêcherait le jeu de démarrer.
var kinds = map[string]string{
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json",
	".wasm": "application/wasm", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".bin": "application/octet-stream", ".ktx2": "image/ktx2", ".hdr": "application/octet-stream",
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml", ".ico": "image/x-icon",
	".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8",
}

// Ajouté à la page : un fil tendu vers le programme (quand il se rompt, le jeu est fermé), et l'icône de la fenêtre.
const thread = `<script>window.DRIFTLAB_WINDOWS=true;new EventSource("/_vivant");</script>`

func handler(game fs.FS, port int) http.Handler {
	born := time.Now()
	allowed := map[string]bool{fmt.Sprintf("localhost:%d", port): true, fmt.Sprintf("127.0.0.1:%d", port): true, fmt.Sprintf("[::1]:%d", port): true}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// seule la fenêtre du jeu a le droit de demander quelque chose
		if !allowed[r.Host] || (r.Method != http.MethodGet && r.Method != http.MethodHead) {
			http.Error(w, "refusé", http.StatusForbidden)
			return
		}
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		switch r.URL.Path {
		case "/_bonjour":
			_, _ = io.WriteString(w, hello)
			return
		case "/_vivant":
			alive(w, r)
			return
		case "/_icone.png":
			h.Set("Content-Type", "image/png")
			_, _ = w.Write(icon)
			return
		}
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "" {
			name = "index.html"
		}
		b, err := fs.ReadFile(game, name)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		ext := strings.ToLower(path.Ext(name))
		if k := kinds[ext]; k != "" {
			h.Set("Content-Type", k)
		} else {
			h.Set("Content-Type", "application/octet-stream")
		}
		if name == "index.html" {
			b = bytes.Replace(b, []byte(`href="data:,"`), []byte(`href="/_icone.png"`), 1)
			b = bytes.Replace(b, []byte("</head>"), []byte(thread+"</head>"), 1)
			if !bytes.Contains(b, []byte(thread)) {
				b = append([]byte(thread), b...)
			}
		}
		if strings.HasPrefix(name, "assets/") {
			h.Set("Cache-Control", "public, max-age=31536000, immutable") // leur nom change à chaque version
		} else {
			h.Set("Cache-Control", "no-cache")
		}
		http.ServeContent(w, r, name, born, bytes.NewReader(b))
	})
}

func alive(w http.ResponseWriter, r *http.Request) {
	f, ok := w.(http.Flusher)
	if !ok {
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	live.Add(1)
	opened.Store(true)
	defer func() {
		last.Store(time.Now().UnixMilli())
		live.Add(-1)
	}()
	t := time.NewTicker(10 * time.Second)
	defer t.Stop()
	for {
		if _, err := io.WriteString(w, ": ok\n\n"); err != nil {
			return
		}
		f.Flush()
		select {
		case <-r.Context().Done():
			return
		case <-t.C:
		}
	}
}

// Attend la fermeture du jeu. Une page rechargée revient en une seconde : on patiente un peu avant de s'arrêter.
func wait(gone <-chan struct{}) {
	start := time.Now()
	for {
		time.Sleep(500 * time.Millisecond)
		if live.Load() > 0 {
			continue
		}
		if opened.Load() {
			if time.Now().UnixMilli()-last.Load() > 6000 {
				return
			}
			continue
		}
		select {
		case <-gone:
			// fenêtre fermée avant d'avoir rien chargé ; le navigateur a pu aussi passer la main à un autre processus
			if time.Since(start) > 60*time.Second {
				return
			}
		default:
			if time.Since(start) > 10*time.Minute {
				return
			}
		}
	}
}

// Ouvre la fenêtre du jeu. Le canal se ferme quand le navigateur s'arrête.
func show(url, home string) (<-chan struct{}, error) {
	args := append([]string{
		"--app=" + url,
		"--user-data-dir=" + filepath.Join(home, "profil"), // profil à part : ni l'historique ni les extensions du joueur
		"--no-first-run", "--no-default-browser-check", "--disable-search-engine-choice-screen", "--hide-crash-restore-bubble",
		"--start-maximized",
		"--force_high_performance_gpu", // ordinateur à deux cartes graphiques : la plus forte
		"--ignore-gpu-blocklist",
		"--autoplay-policy=no-user-gesture-required",
		"--disable-background-mode",
		"--disable-features=Translate,msEdgeSidebarV2,msHubApps,msImplicitSignin",
	}, extra()...)
	var why error
	for _, b := range browsers() {
		if _, err := os.Stat(b); err != nil {
			continue
		}
		c := exec.Command(b, args...)
		if err := c.Start(); err != nil {
			why = err
			log.Println(b, ":", err)
			continue
		}
		log.Println("ouvert avec", b)
		gone := make(chan struct{})
		go func() {
			_ = c.Wait()
			close(gone)
		}()
		return gone, nil
	}
	if why != nil {
		return nil, fmt.Errorf("Le navigateur n’a pas pu s’ouvrir : %w", why)
	}
	return nil, errors.New("DriftLab a besoin de Microsoft Edge ou de Google Chrome, et aucun des deux n’a été trouvé sur cet ordinateur.")
}
