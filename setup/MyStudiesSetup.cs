// Assistant d'installation de MyStudies (setup.exe). Compilé par setup\construire.ps1 (csc de .NET Framework 4, déjà dans Windows).
// Il vérifie git, gh et Python, connecte GitHub, demande le prénom et le dossier des cours, puis lance installer.ps1 du dépôt.
// Options : /apercu <dossier> = une image PNG de chaque page ; /essai = parcours complet sans rien installer ; /test-installation (voir Main).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

static class Programme
{
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    [STAThread]
    static void Main(string[] args)
    {
        try { SetProcessDPIAware(); } catch { }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool essai = Array.IndexOf(args, "/essai") >= 0;
        int i = Array.IndexOf(args, "/apercu");
        if (i >= 0 && i + 1 < args.Length) { Assistant.Apercu(args[i + 1]); return; }
        int k = Array.IndexOf(args, "/test-installation");  // <racine> <prénom> <journal> : l'étape Installation seule, en essai
        if (k >= 0 && k + 3 < args.Length) { Environment.Exit(Assistant.TestInstallation(args[k + 1], args[k + 2], args[k + 3])); return; }
        Application.Run(new Assistant(essai));
    }
}

class Assistant : Form
{
    const string DEPOT = "Didros75/revision-efrei-app";
    static readonly Color BLEU = Color.FromArgb(0, 103, 168);

    readonly bool essai;
    readonly Panel image = new Panel(), contenu = new Panel(), bas = new Panel();
    readonly Label titre = new Label(), texte = new Label();
    readonly Button retour = new Button(), suivant = new Button(), annuler = new Button();
    readonly List<Action> pages = new List<Action>();
    int page;
    bool installe, enCours;
    readonly Image logo;
    string login = "";

    // Page 2 : programmes ; page 3 : GitHub ; page 4 : tes cours ; page 5 : installation.
    readonly Label[] etatsProg = new Label[3];
    readonly Button[] boutonsProg = new Button[3];
    static readonly string[,] PROGRAMMES = {
        { "git", "Git (télécharge l'appli)", "Git.Git" },
        { "gh", "GitHub CLI (ton compte GitHub)", "GitHub.cli" },
        { "py", "Python (fait tourner l'appli)", "Python.Python.3.13" } };
    readonly Label etatGithub = new Label();
    readonly Button boutonGithub = new Button();
    readonly TextBox prenom = new TextBox(), dossier = new TextBox(), journal = new TextBox();
    readonly CheckBox boite = new CheckBox(), ouvrir = new CheckBox();
    readonly ProgressBar barre = new ProgressBar();

    public Assistant(bool essai)
    {
        this.essai = essai;
        Text = "Installation de MyStudies" + (essai ? " (essai)" : "");
        SuspendLayout();
        Font = new Font("Segoe UI", 9f);
        ClientSize = new Size(640, 440);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        using (var s = typeof(Assistant).Assembly.GetManifestResourceStream("logo.png")) logo = Image.FromStream(s);
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

        image.SetBounds(0, 0, 190, 386);
        image.Paint += DessinerImage;
        bas.SetBounds(0, 386, 640, 54);
        bas.BackColor = SystemColors.Control;
        bas.Paint += (o, e) => e.Graphics.DrawLine(SystemPens.ControlDark, 0, 0, bas.Width, 0);
        contenu.SetBounds(190, 0, 450, 386);
        titre.SetBounds(22, 18, 410, 50);
        titre.Font = new Font("Segoe UI", 13f, FontStyle.Bold);
        texte.SetBounds(22, 70, 410, 76);
        retour.Text = "< Retour"; retour.SetBounds(338, 14, 88, 27);
        suivant.Text = "Suivant >"; suivant.SetBounds(428, 14, 88, 27);
        annuler.Text = "Annuler"; annuler.SetBounds(534, 14, 88, 27);
        bas.Controls.AddRange(new Control[] { retour, suivant, annuler });
        Controls.AddRange(new Control[] { contenu, image, bas });
        AcceptButton = suivant;

        retour.Click += (o, e) => Aller(page - 1);
        suivant.Click += (o, e) => Suivant();
        annuler.Click += (o, e) => Close();
        FormClosing += (o, e) =>
        {
            if (enCours) { e.Cancel = true; return; }
            if (!installe && page > 0 && e.CloseReason == CloseReason.UserClosing &&
                MessageBox.Show(this, "Arrêter l'installation de MyStudies ?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes)
                e.Cancel = true;
        };

        pages.Add(PageBienvenue);
        pages.Add(PageProgrammes);
        pages.Add(PageGithub);
        pages.Add(PageCours);
        pages.Add(PageInstallation);
        pages.Add(PageFin);
        ConstruireControles();
        // Comme le concepteur de Visual Studio : l'échelle est posée après les contrôles, puis appliquée (écrans à 125 %, 150 %…).
        AutoScaleDimensions = new SizeF(96f, 96f);
        AutoScaleMode = AutoScaleMode.Dpi;
        ResumeLayout(false);
        Aller(0);
    }

    void DessinerImage(object o, PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        var r = image.ClientRectangle;
        using (var fond = new LinearGradientBrush(r, Color.FromArgb(0, 120, 190), Color.FromArgb(0, 70, 130), 90f)) g.FillRectangle(fond, r);
        int t = (int)(r.Width * 0.62);
        g.DrawImage(logo, (r.Width - t) / 2, 70, t, t);
        using (var f = new Font("Segoe UI", 14f, FontStyle.Bold))
        using (var format = new StringFormat { Alignment = StringAlignment.Center })
            g.DrawString("MyStudies", f, Brushes.White, new RectangleF(0, 80 + t, r.Width, f.GetHeight(g) * 1.5f), format);
    }

    // ---------- pages ----------
    readonly List<Control> controlesPage = new List<Control>();

    void Montrer(params Control[] l)
    {
        foreach (var c in l) { c.Visible = true; controlesPage.Add(c); }
    }

    void Aller(int n)
    {
        foreach (var c in controlesPage) c.Visible = false;
        controlesPage.Clear();
        page = Math.Max(0, Math.Min(pages.Count - 1, n));
        retour.Enabled = page > 0 && page < 4;
        suivant.Enabled = true;
        suivant.Text = "Suivant >";
        annuler.Enabled = true;
        pages[page]();
    }

    void Entete(string t, string x)
    {
        titre.Text = t;
        texte.Text = x;
        Montrer(titre, texte);
    }

    void ConstruireControles()
    {
        contenu.Controls.Add(titre);
        contenu.Controls.Add(texte);
        for (int i = 0; i < 3; i++)
        {
            var nom = new Label { Text = PROGRAMMES[i, 1], AutoSize = false };
            nom.SetBounds(22, 150 + i * 44, 230, 24);
            etatsProg[i] = new Label();
            etatsProg[i].SetBounds(256, 150 + i * 44, 80, 24);
            boutonsProg[i] = new Button { Text = "Installer", Tag = i };
            boutonsProg[i].SetBounds(338, 146 + i * 44, 92, 27);
            boutonsProg[i].Click += InstallerProgramme;
            nom.Tag = "prog";
            contenu.Controls.AddRange(new Control[] { nom, etatsProg[i], boutonsProg[i] });
        }
        etatGithub.SetBounds(22, 160, 410, 60);
        boutonGithub.Text = "Se connecter à GitHub";
        boutonGithub.SetBounds(22, 226, 180, 30);
        boutonGithub.Click += ConnecterGithub;

        var lp = new Label { Text = "Ton prénom", Tag = "cours" }; lp.SetBounds(22, 140, 200, 20);
        prenom.SetBounds(22, 162, 200, 24); prenom.MaxLength = 40;
        var ld = new Label { Text = "Dossier de tes cours (il sera créé s'il n'existe pas)", Tag = "cours" }; ld.SetBounds(22, 200, 410, 20);
        dossier.SetBounds(22, 222, 318, 24);
        var parcourir = new Button { Text = "Parcourir…", Tag = "cours" }; parcourir.SetBounds(344, 220, 88, 27);
        parcourir.Click += (o, e) =>
        {
            using (var d = new FolderBrowserDialog { Description = "Dossier de tes cours", SelectedPath = dossier.Text })
                if (d.ShowDialog(this) == DialogResult.OK) dossier.Text = d.SelectedPath;
        };
        boite.Text = "Lire mes cours et ajouter des événements depuis mon téléphone (crée le dépôt privé mystudies-boite sur mon GitHub)";
        boite.SetBounds(22, 262, 410, 40);
        contenu.Controls.AddRange(new Control[] { lp, prenom, ld, dossier, parcourir, boite, etatGithub, boutonGithub });

        barre.SetBounds(22, 150, 410, 16);
        barre.Style = ProgressBarStyle.Marquee;
        journal.SetBounds(22, 176, 410, 196);
        journal.Multiline = true; journal.ReadOnly = true; journal.ScrollBars = ScrollBars.Vertical;
        journal.Font = new Font("Consolas", 8.5f);
        journal.BackColor = Color.White;
        ouvrir.Text = "Ouvrir MyStudies maintenant";
        ouvrir.Checked = true;
        ouvrir.SetBounds(22, 200, 300, 24);
        contenu.Controls.AddRange(new Control[] { barre, journal, ouvrir });
        foreach (Control c in contenu.Controls) c.Visible = false;

        var conf = LireReglages();
        prenom.Text = conf.ContainsKey("prenom") ? Convert.ToString(conf["prenom"]) : "";
        dossier.Text = conf.ContainsKey("racine") ? Convert.ToString(conf["racine"]) : DossierParDefaut();
    }

    void PageBienvenue()
    {
        bool maj = Directory.Exists(Path.Combine(DossierAppli(), ".git"));
        Entete("Bienvenue dans l'installation de MyStudies",
            (maj ? "MyStudies est déjà sur ce PC : l'assistant va le mettre à jour." : "Cet assistant installe MyStudies, ton appli de révision, sur ce PC.") +
            "\n\nIl vérifie les programmes nécessaires, connecte ton compte GitHub et te demande où sont tes cours. Clique sur Suivant pour continuer.");
    }

    void PageProgrammes()
    {
        Entete("Programmes nécessaires", "MyStudies a besoin de ces trois programmes. Clique sur Installer pour ceux qui manquent (une fenêtre noire s'ouvre, laisse-la finir).");
        foreach (Control c in contenu.Controls) if ("prog".Equals(c.Tag)) Montrer(c);
        RafraichirChemin();
        bool tout = true;
        for (int i = 0; i < 3; i++)
        {
            bool ok = Trouver(PROGRAMMES[i, 0]) != null;
            tout &= ok;
            etatsProg[i].Text = ok ? "✔ présent" : "✘ manquant";
            etatsProg[i].ForeColor = ok ? Color.SeaGreen : Color.Firebrick;
            Montrer(etatsProg[i]);
            if (!ok) Montrer(boutonsProg[i]);
        }
        suivant.Enabled = tout;
    }

    void InstallerProgramme(object o, EventArgs e)
    {
        int i = (int)((Button)o).Tag;
        if (Trouver("winget") == null)
        {
            Process.Start(new[] { "https://git-scm.com/download/win", "https://cli.github.com/", "https://www.python.org/downloads/" }[i]);
            return;
        }
        if (essai) { MessageBox.Show(this, "(essai) winget install -e --id " + PROGRAMMES[i, 2]); return; }
        Attendre(() => Lancer(Trouver("winget"), "install -e --id " + PROGRAMMES[i, 2], true), () => Aller(1));
    }

    void PageGithub()
    {
        Entete("Ton compte GitHub", "L'appli se télécharge et se met à jour depuis GitHub. Connecte ton compte : une fenêtre noire te donne un code à 8 caractères, puis ton navigateur s'ouvre pour le coller.");
        Montrer(etatGithub, boutonGithub);
        VerifierGithub();
    }

    void VerifierGithub()
    {
        suivant.Enabled = false;
        string sortie;
        login = Lancer(Trouver("gh"), "api user --jq .login", false, out sortie) == 0 ? sortie.Trim() : "";
        if (login == "")
        {
            etatGithub.Text = "Pas encore connecté.";
            etatGithub.ForeColor = Color.Firebrick;
            boutonGithub.Text = "Se connecter à GitHub";
            return;
        }
        boutonGithub.Text = "Changer de compte";
        bool acces = Lancer(Trouver("gh"), "api repos/" + DEPOT + " --jq .name", false, out sortie) == 0;
        etatGithub.Text = "Connecté : " + login + (acces ? "\n✔ Ton compte a accès à MyStudies."
            : "\n✘ Ce compte n'a pas accès à MyStudies (dépôt privé) : demande à Melvin de t'inviter, accepte l'invitation, puis reviens ici.");
        etatGithub.ForeColor = acces ? Color.SeaGreen : Color.Firebrick;
        suivant.Enabled = acces;
    }

    void ConnecterGithub(object o, EventArgs e)
    {
        if (essai) { MessageBox.Show(this, "(essai) gh auth login --web -h github.com -p https"); VerifierGithub(); return; }
        Attendre(() => Lancer(Trouver("gh"), "auth login --web -h github.com -p https", true), VerifierGithub);
    }

    void PageCours()
    {
        Entete("Tes cours", "Ton prénom sert à l'accueil de l'appli. Le dossier des cours contient tes années (P1, P2…) : l'appli lit et range tes cours dedans.");
        foreach (Control c in contenu.Controls) if ("cours".Equals(c.Tag)) Montrer(c);
        Montrer(prenom, dossier, boite);
        suivant.Text = "Installer";
    }

    void PageInstallation()
    {
        Entete("Installation", "Téléchargement de l'appli et de ses modules Python. Ça peut prendre quelques minutes.");
        Montrer(barre, journal);
        suivant.Enabled = false;
        annuler.Enabled = false;
        journal.Clear();
        enCours = true;
        string racine = dossier.Text.Trim().Trim('"'), p = prenom.Text.Trim();
        bool avecBoite = boite.Checked;
        var t = new Thread(() =>
        {
            int code = 1;
            try { code = Installer(racine, p, avecBoite); }
            catch (Exception ex) { Ecrire("Erreur : " + ex.Message); }
            BeginInvoke((Action)(() =>
            {
                enCours = false;
                barre.Style = ProgressBarStyle.Blocks;
                barre.Value = code == 0 ? 100 : 0;
                annuler.Enabled = true;
                if (code == 0) { installe = true; Aller(5); }
                else
                {
                    texte.Text = "L'installation n'a pas marché. Lis la fin du journal ci-dessous, puis clique sur Retour pour réessayer.";
                    retour.Enabled = true;
                }
            }));
        });
        t.IsBackground = true;
        t.Start();
    }

    void PageFin()
    {
        Entete("MyStudies est installé", "Tu le retrouves sur le Bureau et dans le menu Démarrer.\n\nPour utiliser Claude dans l'appli, connecte ton compte Claude depuis l'appli (panneau Claude)." +
            (boite.Checked ? "\nPour le téléphone : dans l'appli, Réglages → Téléphone → « Créer le jeton », puis scanne le QR code." : ""));
        texte.Height = 110;
        Montrer(ouvrir);
        retour.Enabled = false;
        annuler.Enabled = false;
        suivant.Text = "Terminer";
    }

    void Suivant()
    {
        if (page == 3)
        {
            string d = dossier.Text.Trim().Trim('"');
            if (!Path.IsPathRooted(d)) { MessageBox.Show(this, "Indique un chemin complet pour le dossier des cours (ex. C:\\Users\\…\\CoursMyStudies)."); return; }
            if (prenom.Text.IndexOfAny("<>\"\\/".ToCharArray()) >= 0) { MessageBox.Show(this, "Le prénom ne doit pas contenir < > \" \\ /"); return; }
        }
        if (page == 5)
        {
            if (ouvrir.Checked && !essai)
            {
                string lnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "MyStudies.lnk");
                if (File.Exists(lnk)) Process.Start(lnk);
            }
            installe = true;
            Close();
            return;
        }
        Aller(page + 1);
    }

    // ---------- installation ----------
    int Installer(string racine, string p, bool avecBoite)
    {
        string configDir = essai ? Path.Combine(Path.GetTempPath(), "mystudies-essai") : Path.Combine(LocalAppData(), "RevisionEfrei");
        Directory.CreateDirectory(configDir);
        Directory.CreateDirectory(racine);
        Ecrire("Dossier des cours : " + racine);
        // Réglages lus par l'appli (claude_appli.reglages) : on garde ce qui y est déjà.
        string fichier = Path.Combine(configDir, "dossier.json");
        var conf = LireReglages(fichier);
        conf["racine"] = racine;
        conf["prenom"] = p;
        File.WriteAllText(fichier, new JavaScriptSerializer().Serialize(conf), new UTF8Encoding(false));
        Ecrire("Réglages enregistrés : " + fichier);

        string gh = Trouver("gh"), sortie;
        if (avecBoite && login != "")
        {
            if (Lancer(gh, "repo view " + login + "/mystudies-boite --json name", false, out sortie) == 0) Ecrire("Boîte du téléphone : déjà là.");
            else if (essai) Ecrire("(essai) gh repo create mystudies-boite --private");
            else Ecrire(Lancer(gh, "repo create mystudies-boite --private", false, out sortie) == 0 ? "Boîte du téléphone créée : " + login + "/mystudies-boite" : "Boîte pas créée : " + sortie);
        }

        Ecrire("Téléchargement du script d'installation…");
        if (Lancer(gh, "api repos/" + DEPOT + "/contents/installer.ps1 -H \"Accept: application/vnd.github.raw\"", false, out sortie) != 0 || !sortie.Contains("RevisionEfrei"))
        {
            Ecrire("Impossible de lire l'appli sur GitHub : " + sortie);
            return 1;
        }
        string script = Path.Combine(Path.GetTempPath(), "mystudies-installer.ps1");
        File.WriteAllText(script, sortie, new UTF8Encoding(true));
        if (essai) { Ecrire("(essai) powershell -File " + script + " : pas lancé."); return 0; }

        var info = new ProcessStartInfo("powershell.exe", "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\"")
        {
            UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables["MYSTUDIES_SANS_LANCER"] = "1";  // l'assistant ouvre l'appli lui-même à la fin
        info.EnvironmentVariables["PATH"] = Environment.GetEnvironmentVariable("PATH");
        using (var pr = new Process { StartInfo = info })
        {
            pr.OutputDataReceived += (o, e) => { if (e.Data != null) Ecrire(e.Data); };
            pr.ErrorDataReceived += (o, e) => { if (e.Data != null) Ecrire(e.Data); };
            pr.Start();
            pr.BeginOutputReadLine();
            pr.BeginErrorReadLine();
            pr.WaitForExit();
            Ecrire(pr.ExitCode == 0 ? "Terminé." : "Le script s'est arrêté (code " + pr.ExitCode + ").");
            return pr.ExitCode;
        }
    }

    void Ecrire(string ligne)
    {
        if (InvokeRequired) { BeginInvoke((Action<string>)Ecrire, ligne); return; }
        journal.AppendText(ligne + Environment.NewLine);
    }

    // ---------- outils ----------
    static string LocalAppData() { return Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData); }
    static string DossierAppli() { return Path.Combine(LocalAppData(), "Programs", "RevisionEfrei"); }

    static string DossierParDefaut()
    {
        string accueil = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        string docs = Path.Combine(accueil, "OneDrive", "Documents");
        if (!Directory.Exists(docs)) docs = Path.Combine(accueil, "Documents");
        return Path.Combine(docs, "CoursMyStudies");
    }

    static Dictionary<string, object> LireReglages(string fichier = null)
    {
        try
        {
            var d = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(fichier ?? Path.Combine(LocalAppData(), "RevisionEfrei", "dossier.json")));
            if (d != null) return d;
        }
        catch { }
        return new Dictionary<string, object>();
    }

    // Après un « winget install », le PATH de ce processus est périmé : on le relit dans le registre.
    static void RafraichirChemin()
    {
        string m = Registry.GetValue(@"HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Control\Session Manager\Environment", "Path", "") as string ?? "";
        string u = Registry.GetValue(@"HKEY_CURRENT_USER\Environment", "Path", "") as string ?? "";
        Environment.SetEnvironmentVariable("PATH", Environment.ExpandEnvironmentVariables(m + ";" + u));
    }

    static string Trouver(string nom)
    {
        foreach (var d in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            try { string f = Path.Combine(d.Trim(), nom + ".exe"); if (d.Trim() != "" && File.Exists(f)) return f; } catch { }
        }
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        foreach (var f in new[] {
            Path.Combine(pf, "Git", "cmd", nom + ".exe"), Path.Combine(pf, "GitHub CLI", nom + ".exe"),
            Path.Combine(LocalAppData(), "Programs", "Python", "Launcher", nom + ".exe"),
            Path.Combine(LocalAppData(), "Microsoft", "WindowsApps", nom + ".exe") })
            if (File.Exists(f)) return f;
        return null;
    }

    static int Lancer(string exe, string args, bool fenetre)
    {
        string s;
        return Lancer(exe, args, fenetre, out s);
    }

    // fenetre = true : une console visible (winget, connexion GitHub) ; sinon on lit sa sortie, sans fenêtre.
    static int Lancer(string exe, string args, bool fenetre, out string sortie)
    {
        sortie = "";
        if (exe == null) return -1;
        var info = new ProcessStartInfo(exe, args) { UseShellExecute = false, CreateNoWindow = !fenetre };
        if (!fenetre)
        {
            info.RedirectStandardOutput = info.RedirectStandardError = true;
            info.StandardOutputEncoding = info.StandardErrorEncoding = Encoding.UTF8;
        }
        try
        {
            using (var p = Process.Start(info))
            {
                if (!fenetre)
                {
                    var err = p.StandardError.ReadToEndAsync();
                    sortie = p.StandardOutput.ReadToEnd();
                    p.WaitForExit();
                    if (p.ExitCode != 0) sortie += err.Result;
                }
                else p.WaitForExit();
                return p.ExitCode;
            }
        }
        catch (Exception e) { sortie = e.Message; return -1; }
    }

    // Lance une action longue hors de la fenêtre (qui reste dessinée), puis revient.
    void Attendre(Func<int> action, Action apres)
    {
        Enabled = false;
        UseWaitCursor = true;
        var t = new Thread(() =>
        {
            try { action(); } catch { }
            BeginInvoke((Action)(() => { Enabled = true; UseWaitCursor = false; RafraichirChemin(); apres(); }));
        });
        t.IsBackground = true;
        t.Start();
    }

    public static int TestInstallation(string racine, string p, string sortie)
    {
        var a = new Assistant(true);
        int code = a.Installer(racine, p, false);
        File.WriteAllText(sortie, a.journal.Text + "code " + code, new UTF8Encoding(false));
        return code;
    }

    // ---------- aperçu : une image par page ----------
    public static void Apercu(string dossierSortie)
    {
        Directory.CreateDirectory(dossierSortie);
        var a = new Assistant(true) { ShowInTaskbar = false, StartPosition = FormStartPosition.Manual, Location = new Point(-3000, -3000) };
        a.Show();
        for (int n = 0; n < a.pages.Count; n++)
        {
            if (n == 4) { a.Entete("Installation", "Téléchargement de l'appli et de ses modules Python. Ça peut prendre quelques minutes."); a.Montrer(a.barre, a.journal); a.journal.Text = "Dossier des cours : C:\\…\\CoursMyStudies\r\nTéléchargement du script d'installation…"; }
            else a.Aller(n);
            Application.DoEvents();
            using (var b = new Bitmap(a.Width, a.Height))
            {
                a.DrawToBitmap(b, new Rectangle(0, 0, a.Width, a.Height));
                b.Save(Path.Combine(dossierSortie, "page" + (n + 1) + ".png"));
            }
            foreach (var c in a.controlesPage) c.Visible = false;
            a.controlesPage.Clear();
        }
        a.installe = true;
        a.Close();
    }
}
