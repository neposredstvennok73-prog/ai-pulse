using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace AIPulse.Windows
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            if (Array.IndexOf(args, "--self-test") >= 0)
            {
                Uri u;
                return MainWindow.TryPanel("http://192.168.1.3:8767/#" + new string('a', 32), out u)
                    && !MainWindow.TryPanel("https://example.com:8767/#" + new string('a', 32), out u)
                    && !MainWindow.TryPanel("http://127.0.0.1:8767/#" + new string('a', 32), out u)
                    && MainWindow.HomeSelfTest() && ReleaseUpdates.SelfTest() ? 0 : 1;
            }
            if (Array.IndexOf(args, "--update-check-test") >= 0)
            {
                try
                {
                    var current = ReleaseUpdates.ReadInstalled(AppDomain.CurrentDomain.BaseDirectory);
                    var latest = ReleaseUpdates.FetchLatest();
                    return latest != null && latest.CompareTo(current) >= 0 ? 0 : 3;
                }
                catch (WebException e) { return 20 + (int)e.Status; }
                catch (Exception) { return 4; }
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool lifecycleTest = Array.IndexOf(args, "--lifecycle-test") >= 0;
            if (lifecycleTest)
            {
                using (var test = new MainWindow(true))
                {
                    Application.Run(test);
                    return test.LifecycleVerified ? 0 : 2;
                }
            }
            using (var activation = new System.Threading.EventWaitHandle(false, System.Threading.EventResetMode.AutoReset, @"Local\AI-Pulse-Show-6"))
            using (var mutex = new System.Threading.Mutex(false, @"Local\AI-Pulse-Launcher-6"))
            {
                bool acquired;
                try { acquired = mutex.WaitOne(0); }
                catch (System.Threading.AbandonedMutexException) { acquired = true; }
                if (!acquired) { activation.Set(); return 0; }
                try
                {
                    using (var window = new MainWindow(false))
                    {
                        var listener = System.Threading.ThreadPool.RegisterWaitForSingleObject(activation, delegate { window.RequestShow(); }, null, -1, false);
                        try { Application.Run(window); }
                        finally { listener.Unregister(null); }
                    }
                }
                finally { mutex.ReleaseMutex(); }
            }
            return 0;
        }
    }

    internal sealed class MainWindow : Form
    {
        private readonly Color ink = Color.FromArgb(244, 246, 249);
        private readonly Color muted = Color.FromArgb(173, 173, 173);
        private readonly Color accent = Color.FromArgb(238, 238, 238);
        private readonly Label status, detail, modelTitle, modelHint, phoneState, qrPlaceholder, hint, footer;
        private readonly LinkLabel diagnosticLink;
        private const string QrInstructions = "1. Подключи телефон к той же домашней сети.\n2. Наведи камеру на QR-код.\n3. Открой ссылку на телефоне.";
        private readonly PictureBox qr;
        private readonly Panel qrPanel;
        private readonly Button open, pair, copy, retry, network;
        private readonly Timer timeout, homeTimer;
        private bool homeProbeBusy, qrOpen;
        private int homeFailures;
        private readonly NotifyIcon tray;
        private readonly Icon trayIcon;
        private readonly ToolStripItem trayPanel, trayUpdate, trayDiagnostics;
        private readonly ContextMenuStrip trayMenu;
        private readonly bool lifecycleTest;
        internal bool LifecycleVerified { get; private set; }
        private Process child;
        private Uri panel;
        private string host;
        private bool closing, failed, quitRequested, trayNoticeShown;

        internal sealed class Reply
        {
            public Reply() {}
            public string kind { get; set; }
            public string panelUrl { get; set; }
            public string qrPngBase64 { get; set; }
            public string networkName { get; set; }
            public string message { get; set; }
        }

        internal MainWindow(bool lifecycleTest)
        {
            this.lifecycleTest = lifecycleTest;
            Text = "AI Pulse";
            Font = new Font("Segoe UI", 10f);
            BackColor = Color.FromArgb(13, 13, 13);
            ForeColor = ink;
            ClientSize = new Size(500, 420);
            AutoScaleMode = AutoScaleMode.Dpi;
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            if (lifecycleTest) { Opacity = 0; ShowInTaskbar = false; }
            trayMenu = new ContextMenuStrip();
            trayMenu.Items.Add("Показать окно AI Pulse", null, delegate { ShowPairing(); });
            trayPanel = trayMenu.Items.Add("Открыть панель на ПК", null, delegate { OpenPanel(); });
            trayMenu.Items.Add("Подключить по QR", null, delegate { ShowPairing(); SetQrOpen(true); });
            trayMenu.Items.Add("Выключить монитор", null, delegate { QuitMonitor(); });
            trayUpdate = new ToolStripMenuItem("Проверить обновления", null, delegate { CheckUpdates(); });
            trayMenu.Items.Insert(trayMenu.Items.Count - 1, trayUpdate);
            trayDiagnostics = new ToolStripMenuItem("Диагностика связи", null, delegate { CheckConnection(); });
            trayMenu.Items.Insert(trayMenu.Items.Count - 1, trayDiagnostics);
            trayIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (trayIcon != null) Icon = trayIcon;
            tray = new NotifyIcon { Icon = trayIcon ?? SystemIcons.Application, Text = "AI Pulse • локальный монитор", ContextMenuStrip = trayMenu, Visible = !lifecycleTest };
            tray.DoubleClick += delegate { ShowPairing(); };

            Label title = MakeLabel("AI Pulse.", 24, 18, 450, 53, 32f, ink);
            title.Font = new Font("Georgia", 30f);
            status = MakeLabel("Монитор запускается", 26, 78, 318, 27, 13f, accent);
            status.Font = new Font("Segoe UI Semibold", 13f);
            detail = MakeLabel("Проверяю домашнюю сеть…", 26, 108, 448, 40, 10f, muted);
            diagnosticLink = new LinkLabel { Text = "Диагностика", Bounds = new Rectangle(350, 80, 124, 22),
                TextAlign = ContentAlignment.MiddleRight, Font = new Font("Segoe UI", 9f),
                LinkColor = muted, ActiveLinkColor = ink, VisitedLinkColor = muted, DisabledLinkColor = Color.DimGray,
                LinkBehavior = LinkBehavior.HoverUnderline, TabIndex = 2 };
            diagnosticLink.LinkClicked += delegate { CheckConnection(); };
            Controls.Add(diagnosticLink);
            MakeRule(26, 156, 448);
            MakeLabel("ЛОКАЛЬНАЯ МОДЕЛЬ", 26, 172, 448, 18, 9f, muted);
            modelTitle = MakeLabel("Жду данные модели", 26, 194, 448, 32, 15f, ink);
            modelTitle.Font = new Font("Segoe UI Semibold", 15f);
            modelTitle.AutoEllipsis = true;
            modelHint = MakeLabel("", 26, 232, 448, 42, 10f, muted);
            MakeRule(26, 280, 448);
            phoneState = MakeLabel("Телефон: проверка связи", 26, 293, 448, 26, 10f, muted);
            open = MakeButton("Открыть панель на ПК", 26, 327, 226, 44, true);
            open.TabIndex = 0;
            open.AccessibleDescription = "Открыть панель с графиками в браузере на этом ПК";
            pair = MakeButton("Подключить телефон", 264, 327, 210, 44, false);
            pair.TabIndex = 1;
            pair.AccessibleDescription = "Показать QR-код для камеры телефона";
            pair.Click += delegate { SetQrOpen(!qrOpen); };
            retry = MakeButton("Повторить подключение", 26, 327, 226, 44, true);
            retry.TabIndex = 0;
            network = MakeButton("Другая сеть ▾", 264, 327, 210, 44, false);
            network.TabIndex = 4;
            footer = MakeLabel("Крестик сворачивает окно. Монитор продолжает работать.", 26, 384, 448, 20, 9f, muted);
            qrPanel = new Panel { Location = new Point(26, 390), Size = new Size(198, 198), BackColor = Color.White };
            Controls.Add(qrPanel);
            qr = new PictureBox { Dock = DockStyle.Fill, SizeMode = PictureBoxSizeMode.Zoom, Visible = false };
            qrPlaceholder = new Label { Dock = DockStyle.Fill, ForeColor = muted, Text = "QR ещё не готов", TextAlign = ContentAlignment.MiddleCenter };
            qrPanel.Controls.Add(qrPlaceholder);
            qrPanel.Controls.Add(qr);
            hint = MakeLabel(QrInstructions, 243, 390, 231, 112, 10f, muted);
            copy = MakeButton("Копировать ссылку для телефона", 243, 509, 231, 36, false);
            copy.Font = new Font("Segoe UI", 9f);
            copy.TabIndex = 3;
            AcceptButton = null;
            open.Click += delegate { OpenPanel(); };
            copy.Click += delegate { if (panel != null) try { Clipboard.SetText(panel.AbsoluteUri); hint.Text = "Ссылка скопирована. Вставь её в разделе «Связь» приложения AI Pulse на телефоне."; } catch { hint.Text = "Ссылку скопировать не удалось. Отсканируй QR камерой телефона."; } };
            retry.Click += delegate { StartBackend(); };
            network.Click += delegate { SelectNetwork(); };
            timeout = new Timer { Interval = 12000 };
            timeout.Tick += delegate { timeout.Stop(); StopBackend(); SetFailure("Запуск занял слишком много времени. Проверь подключение к сети и нажми «Повторить»."); };
            homeTimer = new Timer { Interval = 3600 };
            homeTimer.Tick += delegate { ProbeHome(); };
            VisibleChanged += delegate {
                if (closing || lifecycleTest || panel == null) return;
                if (Visible) { ProbeHome(); homeTimer.Start(); }
                else homeTimer.Stop();
            };
            Shown += delegate { StartBackend(); };
            SetStarting();
        }

        private void MakeRule(int x, int y, int width)
        {
            Controls.Add(new Panel { Bounds = new Rectangle(x, y, width, 1), BackColor = Color.FromArgb(45, 45, 45), TabStop = false });
        }

        private Label MakeLabel(string text, int x, int y, int w, int h, float size, Color color)
        {
            Label l = new Label { Text = text, Bounds = new Rectangle(x, y, w, h), Font = new Font("Segoe UI", size), ForeColor = color, UseMnemonic = false };
            Controls.Add(l);
            return l;
        }

        private Button MakeButton(string text, int x, int y, int w, int h, bool primary)
        {
            Button b = new Button { Text = text, Bounds = new Rectangle(x, y, w, h), FlatStyle = FlatStyle.Flat,
                BackColor = primary ? accent : Color.FromArgb(25, 25, 25), ForeColor = primary ? Color.FromArgb(16, 16, 16) : ink,
                Cursor = Cursors.Hand, UseMnemonic = false, UseVisualStyleBackColor = false };
            b.FlatAppearance.BorderSize = primary ? 0 : 1;
            b.FlatAppearance.BorderColor = Color.FromArgb(80, 80, 80);
            b.FlatAppearance.MouseOverBackColor = primary ? Color.White : Color.FromArgb(42, 42, 42);
            b.FlatAppearance.MouseDownBackColor = primary ? Color.FromArgb(209, 209, 209) : Color.FromArgb(52, 52, 52);
            Controls.Add(b);
            return b;
        }

        private void ClearPairing()
        {
            homeTimer.Stop();
            panel = null;
            trayPanel.Enabled = false;
            homeFailures = 0;
            SetQrOpen(false);
            pair.Enabled = false;
            qr.Visible = false;
            Image old = qr.Image;
            qr.Image = null;
            if (old != null) old.Dispose();
            qrPlaceholder.Visible = true;
            qrPanel.BackColor = Color.FromArgb(28, 28, 28);
            open.Enabled = false;
            copy.Visible = false;
        }

        private void SetStarting()
        {
            ClearPairing();
            failed = false;
            status.ForeColor = accent;
            status.Text = "Монитор запускается";
            detail.Text = "Проверяю подключение к домашней сети…";
            modelTitle.Text = "Жду данные модели"; modelHint.Text = "";
            phoneState.Text = "Телефон: проверка связи";
            pair.Visible = open.Visible = true;
            retry.Visible = network.Visible = false;
        }

        private void SetFailure(string text)
        {
            timeout.Stop();
            ClearPairing();
            failed = true;
            status.ForeColor = ink;
            status.Text = "Монитор не подключился";
            detail.Text = text;
            modelTitle.Text = "Данные модели недоступны"; modelHint.Text = "";
            phoneState.Text = "Телефон: QR пока недоступен";
            pair.Visible = open.Visible = false;
            retry.Visible = network.Visible = true;
            if (lifecycleTest) QuitMonitor();
        }

        private void StartBackend()
        {
            StopBackend();
            SetStarting();
            string root = AppDomain.CurrentDomain.BaseDirectory;
            string node = Path.Combine(root, "runtime", "node.exe");
            string start = Path.Combine(root, "desktop", "start.cjs");
            if (!File.Exists(node) || !File.Exists(start)) { SetFailure("Распакуй весь ZIP в одну папку, затем снова открой AI Pulse."); return; }
            var info = new ProcessStartInfo(node, "desktop/start.cjs --window") {
                WorkingDirectory = root, CreateNoWindow = true, UseShellExecute = false,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
            if (host != null) info.EnvironmentVariables["AI_PULSE_HOST"] = host;
            else info.EnvironmentVariables.Remove("AI_PULSE_HOST");
            var current = new Process { StartInfo = info, EnableRaisingEvents = true };
            current.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                if (String.IsNullOrEmpty(e.Data) || e.Data.Length > 400000) return;
                string line = e.Data;
                OnUi(delegate { if (child == current && !failed && panel == null) HandleReply(line); });
            };
            current.ErrorDataReceived += delegate { }; // Drain silently; never log reply or stderr.
            current.Exited += delegate { OnUi(delegate {
                if (child == current && !failed)
                {
                    SetFailure("Служба AI Pulse остановилась. Проверь сеть и нажми «Повторить».");
                    if (!Visible && !lifecycleTest) tray.ShowBalloonTip(4000, "AI Pulse: нет связи", "Открой AI Pulse рядом с часами и нажми «Повторить».", ToolTipIcon.Warning);
                }
            }); };
            child = current;
            try
            {
                if (!current.Start()) throw new InvalidOperationException();
                current.BeginOutputReadLine();
                current.BeginErrorReadLine();
                timeout.Start();
            }
            catch { StopBackend(); SetFailure("Не удалось запустить AI Pulse. Проверь, что архив распакован полностью."); }
        }

        private void OnUi(Action action)
        {
            try { if (!closing && IsHandleCreated) BeginInvoke(new Action(delegate { if (!closing) action(); })); }
            catch (InvalidOperationException) {}
        }

        private void HandleReply(string line)
        {
            Reply reply;
            try { reply = new JavaScriptSerializer { MaxJsonLength = 400000, RecursionLimit = 8 }.Deserialize<Reply>(line); }
            catch { return; }
            if (reply == null) return;
            if (reply.kind == "error")
            {
                string error = reply.message ?? "";
                string text = error.IndexOf("EADDRINUSE", StringComparison.OrdinalIgnoreCase) >= 0
                    || error.IndexOf("порт занят", StringComparison.OrdinalIgnoreCase) >= 0
                    ? "Порт занят. Если AI Pulse уже открыт, закрой лишнее окно и нажми «Повторить»."
                    : error.IndexOf("PAIRING_NOT_READY", StringComparison.Ordinal) >= 0
                        ? "Сервер не ответил на проверку. QR скрыт. Нажми «Повторить»."
                        : "Не удалось подключиться к сети. Выбери «Другая сеть» или проверь Wi-Fi и Ethernet.";
                SetFailure(text); return;
            }
            Uri dest;
            if (reply.kind != "ready" || (!TryPanel(reply.panelUrl, out dest) && (!lifecycleTest || !TryPanel(reply.panelUrl, out dest, 18769))) || String.IsNullOrEmpty(reply.qrPngBase64))
                return;
            Bitmap bmp = null;
            try
            {
                byte[] bytes = Convert.FromBase64String(reply.qrPngBase64);
                if (bytes.Length < 24 || bytes.Length > 200000 ||
                    bytes[0] != 137 || bytes[1] != 80 || bytes[2] != 78 || bytes[3] != 71 ||
                    bytes[12] != 73 || bytes[13] != 72 || bytes[14] != 68 || bytes[15] != 82 ||
                    Dimension(bytes, 16) > 1024 || Dimension(bytes, 20) > 1024) throw new ArgumentException();
                using (var stream = new MemoryStream(bytes))
                using (Image picture = Image.FromStream(stream, true, true)) bmp = new Bitmap(picture);
            }
            catch { if (bmp != null) bmp.Dispose(); SetFailure("Не удалось показать QR-код. Нажми «Повторить»."); return; }
            timeout.Stop();
            panel = dest;
            qrPanel.BackColor = Color.White;
            qrPlaceholder.Visible = false;
            qr.Image = bmp;
            qr.Visible = true;
            open.Enabled = pair.Enabled = trayPanel.Enabled = true;
            SetQrOpen(false);
            status.ForeColor = accent;
            status.Text = "Монитор на связи";
            phoneState.Text = "Телефон: ожидаю данные";
            if (!lifecycleTest && Visible) { ProbeHome(); homeTimer.Start(); }
            string name = Regex.Replace(reply.networkName ?? "", @"[\p{C}]", "").Trim();
            if (name.Length > 48) name = name.Substring(0, 48);
            detail.Text = name.Length == 0 ? "Домашняя сеть подключена." : "Сеть: " + name;
            if (lifecycleTest) { timeout.Start(); ProbeHome(); }
        }

        private void SetQrOpen(bool requested)
        {
            qrOpen = requested && panel != null;
            pair.Text = qrOpen ? "Скрыть QR" : "Подключить телефон";
            qrPanel.Visible = hint.Visible = copy.Visible = qrOpen;
            network.Bounds = qrOpen ? new Rectangle(copy.Left, copy.Bottom + 6, copy.Width, open.Height - 6) : pair.Bounds;
            network.Visible = qrOpen;
            footer.Visible = !qrOpen;
            if (qrOpen) hint.Text = QrInstructions;
            // Preserve WinForms DPI autoscaling when folding only the QR section.
            ClientSize = new Size(ClientSize.Width, qrOpen ? Math.Max(qrPanel.Bottom, network.Bottom) + 19 : footer.Bottom + 16);
        }

        private sealed class HomeStatus
        {
            internal string Title, Hint;
            internal bool? Phone;
            internal bool Fresh;
        }

        private static object Value(IDictionary<string, object> row, string key)
        {
            object value;
            return row != null && row.TryGetValue(key, out value) ? value : null;
        }

        private static double Number(object value)
        {
            if (!(value is int || value is long || value is double || value is decimal)) return double.NaN;
            return Convert.ToDouble(value, CultureInfo.InvariantCulture);
        }

        private static bool Positive(double n) { return n > 0 && !double.IsInfinity(n); }

        private static string SafeLabel(object value)
        {
            string name = Regex.Replace(value as string ?? "", @"[\p{C}]", "").Trim();
            return name.Length <= 90 ? name : name.Substring(0, 87) + "…";
        }

        private static bool IsTrue(object value) { return value is bool && (bool)value; }
        private static string Rate(double n) { return n.ToString("0.#", CultureInfo.GetCultureInfo("ru-RU")) + " ток/с"; }

        private static HomeStatus MakeHomeStatus(string payload, long now)
        {
            var doc = new JavaScriptSerializer { MaxJsonLength = 98304, RecursionLimit = 14 }.DeserializeObject(payload) as IDictionary<string, object>;
            if (doc == null || !(Number(Value(doc, "schemaVersion")) >= 3)) return null;
            object phone = Value(Value(doc, "connection") as IDictionary<string, object>, "mobileActive");
            var result = new HomeStatus { Phone = phone is bool ? (bool?)phone : null, Title = "Жду данные модели", Hint = "Обновление ещё не пришло. Обычно это занимает несколько секунд." };
            double stamp = Number(Value(doc, "updated"));
            if (!Positive(stamp) || now - stamp > 15000 || stamp - now > 5000) return result;
            result.Fresh = true;
            var profiles = Value(doc, "profiles") as IEnumerable;
            IDictionary<string, object> best = null;
            int rank = 0;
            if (profiles != null) foreach (object x in profiles)
            {
                var row = x as IDictionary<string, object>;
                if (row == null) continue;
                string phase = Value(row, "phase") as string ?? "";
                string load = Value(row, "loadStatus") as string ?? "";
                bool running = IsTrue(Value(row, "running"));
                int score = running ? (phase == "decode" ? 5 : phase == "prefill" ? 4 : load == "loading" ? 3 : 2)
                    : Positive(Number(Value(row, "last"))) ? 1 : 0;
                if (score > rank) { rank = score; best = row; }
            }
            if (best == null)
            {
                result.Title = "Модель не запущена";
                result.Hint = "Запусти локальную модель на ПК, затем отправь ей запрос.";
                return result;
            }
            string label = SafeLabel(Value(best, "model"));
            if (label.Length == 0) label = SafeLabel(Value(best, "label"));
            result.Title = label.Length == 0 ? "Локальная модель" : label;
            string mode = Value(best, "phase") as string ?? "";
            string loadState = Value(best, "loadStatus") as string ?? "";
            double live = Number(Value(best, "live")), last = Number(Value(best, "last"));
            if (rank == 1) { result.Hint = "Модель остановлена. Последний ответ: " + Rate(last) + "."; return result; }
            if (loadState == "loading") result.Hint = "Модель загружается. Дождись готовности.";
            else if (loadState == "unloaded") result.Hint = "Сервер запущен, но модель ещё не загружена.";
            else if (mode == "prefill") result.Hint = "Модель обрабатывает контекст. Скорость появится, когда начнётся ответ.";
            else if (mode == "decode") result.Hint = Positive(live) ? "Сейчас отвечает: " + Rate(live) + "." : "Модель отвечает. Жду свежий замер скорости.";
            else result.Hint = Positive(last) ? "В ожидании. Последний ответ: " + Rate(last) + "." : "Модель запущена. Отправь ей запрос, чтобы увидеть скорость.";
            return result;
        }

        internal static bool HomeSelfTest()
        {
            const long now = 100000;
            const string head = "{\"schemaVersion\":3,\"updated\":99999,\"connection\":{\"mobileActive\":true},\"profiles\":[";
            const string tail = "]}";
            string idle = "{\"label\":\"Qwen Local\",\"running\":true,\"phase\":\"idle\"}";
            string running = "{\"label\":\"Qwen Local\",\"running\":true,\"phase\":\"decode\",\"live\":24.5}";
            string last = "{\"label\":\"Qwen Local\",\"running\":false,\"last\":21}";
            var active = MakeHomeStatus(head + running + tail, now);
            return MakeHomeStatus(head + idle + tail, now).Hint.Contains("Отправь")
                && active.Phone == true && active.Fresh && active.Hint.Contains("24,5 ток/с")
                && MakeHomeStatus(head + last + tail, now).Hint.Contains("Последний ответ")
                && MakeHomeStatus(head + tail, now).Title == "Модель не запущена"
                && !MakeHomeStatus(head + running + tail, now + 20000).Fresh
                && LinkReport(null, true, LinkState.Unavailable, null).Contains("Не запустился")
                && DiagnosticSelfTest();
        }

        private enum LinkState { AdapterMissing, KeyRejected, Unavailable, Invalid, Fresh, Stale }

        private static HomeStatus ReadHome(Uri current, out LinkState link)
        {
            link = LinkState.Unavailable;
            try
            {
                IPAddress address;
                if (!IPAddress.TryParse(current.Host, out address)) { link = LinkState.Invalid; return null; }
                bool assigned = false;
                foreach (NetworkInterface nic in NetworkInterface.GetAllNetworkInterfaces())
                    if (nic.OperationalStatus == OperationalStatus.Up)
                        foreach (UnicastIPAddressInformation ip in nic.GetIPProperties().UnicastAddresses)
                            if (ip.Address.Equals(address)) assigned = true;
                if (!assigned) { link = LinkState.AdapterMissing; return null; }
                var endpoint = new UriBuilder(current) { Path = "/stats", Fragment = "", Query = "" }.Uri;
                var request = (HttpWebRequest)WebRequest.Create(endpoint);
                request.Timeout = request.ReadWriteTimeout = 1800;
                request.Proxy = null; request.AllowAutoRedirect = false;
                request.Headers[HttpRequestHeader.Authorization] = "Bearer " + current.Fragment.Substring(1);
                request.UserAgent = "AI Pulse Windows";
                using (var response = (HttpWebResponse)request.GetResponse())
                using (var stream = response.GetResponseStream())
                using (var body = new MemoryStream())
                {
                    if (response.StatusCode != HttpStatusCode.OK || stream == null) { link = LinkState.Invalid; return null; }
                    var clock = Stopwatch.StartNew();
                    var buf = new byte[4096]; int count;
                    while ((count = stream.Read(buf, 0, buf.Length)) > 0)
                    {
                        if (clock.ElapsedMilliseconds > 1800) return null;
                        if (body.Length + count > 98304) { link = LinkState.Invalid; return null; }
                        body.Write(buf, 0, count);
                    }
                    link = LinkState.Invalid;
                    var state = MakeHomeStatus(Encoding.UTF8.GetString(body.ToArray()), DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                    if (state != null) link = state.Fresh ? LinkState.Fresh : LinkState.Stale;
                    return state;
                }
            }
            catch (WebException e)
            {
                using (var response = e.Response as HttpWebResponse)
                {
                    if (response != null) link = response.StatusCode == HttpStatusCode.Unauthorized ||
                        response.StatusCode == HttpStatusCode.Forbidden ? LinkState.KeyRejected : LinkState.Invalid;
                }
            }
            catch (Exception) { }
            return null;
        }

        private static string LinkReport(Uri panel, bool failed, LinkState link, HomeStatus state)
        {
            string network = "Пока не проверена";
            string monitor = "Проверка ещё не завершилась";
            string phone = "Нет подтверждения";
            string next = "Дождись запуска монитора и повтори проверку.";
            if (panel == null)
            {
                if (failed)
                {
                    monitor = "Не запустился";
                    next = "В окне AI Pulse нажми «Повторить подключение» или выбери домашнюю сеть.";
                }
            }
            else if (link == LinkState.AdapterMissing)
            {
                network = "Адрес ПК изменился или сеть отключена";
                monitor = "Нет ответа по прежнему адресу";
                next = "Подключи ПК к домашней сети и попробуй ещё раз. Если не помогло, открой новый QR.";
            }
            else
            {
                network = link == LinkState.Unavailable ? "Адрес есть, ответа пока нет" : "Домашний адрес ПК доступен";
                switch (link)
                {
                    case LinkState.KeyRejected:
                        monitor = "Ключ подключения не принят";
                        next = "Перезапусти монитор через меню AI Pulse и отсканируй новый QR.";
                        break;
                    case LinkState.Invalid:
                        monitor = "Ответ не похож на данные AI Pulse";
                        next = "Перезапусти монитор. Если не помогло, проверь, не открыт ли другой экземпляр.";
                        break;
                    case LinkState.Fresh:
                    case LinkState.Stale:
                        monitor = link == LinkState.Fresh ? "Отвечает, данные свежие" : "Отвечает, но данные пока не свежие";
                        if (state != null && state.Phone == true)
                        {
                            phone = "Недавно получал данные";
                            next = link == LinkState.Fresh ? "Связь с телефоном подтверждена." : "Дождись свежих замеров и повтори проверку.";
                        }
                        else
                        {
                            phone = state != null && state.Phone == false ? "Недавних запросов от телефона нет" : "Статус неизвестен";
                            next = "Открой AI Pulse на телефоне и проверь, что он в той же домашней сети. Если нужно, отсканируй QR снова.";
                        }
                        break;
                    default:
                        monitor = "Не ответил на проверку";
                        next = "Повтори проверку через несколько секунд. Если ответа нет, перезапусти монитор из трея.";
                        break;
                }
            }
            return "Сеть: " + network + "\r\nМонитор: " + monitor + "\r\nТелефон: " + phone + "\r\n\r\nЧто сделать: " + next;
        }

        private static bool DiagnosticSelfTest()
        {
            var testUri = new Uri("http://192.168.1.3:8767/#" + new string('x', 32));
            string active = LinkReport(testUri, false, LinkState.Fresh, new HomeStatus { Phone = true });
            string inactive = LinkReport(testUri, false, LinkState.Fresh, new HomeStatus { Phone = false });
            return active.Contains("Недавно получал") && !active.Contains(testUri.Host)
                && !active.Contains(testUri.Fragment) && inactive.Contains("Недавних запросов")
                && LinkReport(testUri, false, LinkState.AdapterMissing, null).Contains("Адрес ПК изменился")
                && LinkReport(testUri, false, LinkState.KeyRejected, null).Contains("Ключ подключения не принят")
                && LinkReport(testUri, false, LinkState.Stale, null).Contains("не свежие");
        }

        private void CheckConnection()
        {
            if (closing || !trayDiagnostics.Enabled) return;
            Uri current = panel;
            bool wasFailed = failed;
            trayDiagnostics.Enabled = diagnosticLink.Enabled = false;
            trayDiagnostics.Text = "Проверяем связь…";
            System.Threading.ThreadPool.QueueUserWorkItem(delegate
            {
                LinkState link = LinkState.Unavailable;
                HomeStatus state = current == null ? null : ReadHome(current, out link);
                OnUi(delegate
                {
                    try
                    {
                        ShowPairing();
                        string report = !Object.ReferenceEquals(current, panel) || wasFailed != failed
                            ? "Состояние монитора изменилось во время проверки. Повтори диагностику." : LinkReport(current, wasFailed, link, state);
                        ShowLinkReport(report);
                    }
                    finally
                    {
                        trayDiagnostics.Text = "Диагностика связи";
                        trayDiagnostics.Enabled = diagnosticLink.Enabled = true;
                    }
                });
            });
        }

        private void ShowLinkReport(string report)
        {
            using (var dialog = new Form())
            {
                dialog.Text = "AI Pulse · Диагностика связи";
                dialog.Font = new Font("Segoe UI", 10f);
                dialog.AutoScaleMode = AutoScaleMode.Dpi;
                dialog.ClientSize = new Size(464, 257);
                dialog.FormBorderStyle = FormBorderStyle.FixedDialog;
                dialog.StartPosition = FormStartPosition.CenterParent;
                dialog.MinimizeBox = dialog.MaximizeBox = dialog.ShowInTaskbar = false;
                dialog.BackColor = BackColor;
                dialog.ForeColor = ink;
                var summary = new TextBox { Bounds = new Rectangle(18, 17, 428, 168), Multiline = true, ReadOnly = true,
                    BorderStyle = BorderStyle.None, ScrollBars = ScrollBars.Vertical, BackColor = BackColor, ForeColor = ink, Text = report };
                var copyReport = new Button { Bounds = new Rectangle(18, 199, 190, 36), Text = "Копировать отчёт",
                    FlatStyle = FlatStyle.Flat, ForeColor = ink, BackColor = Color.FromArgb(25, 25, 25), UseVisualStyleBackColor = false };
                var close = new Button { Bounds = new Rectangle(328, 199, 118, 36), Text = "Закрыть", DialogResult = DialogResult.Cancel };
                copyReport.Click += delegate
                {
                    try { Clipboard.SetText(report); copyReport.Text = "Скопировано"; }
                    catch (Exception) { copyReport.Text = "Не удалось скопировать"; }
                };
                dialog.Controls.AddRange(new Control[] { summary, copyReport, close });
                dialog.CancelButton = close;
                dialog.ActiveControl = close;
                dialog.ShowDialog(this);
            }
        }

        private void ProbeHome()
        {
            if (homeProbeBusy || !Visible || closing || panel == null) return;
            Uri current = panel;
            homeProbeBusy = true;
            System.Threading.ThreadPool.QueueUserWorkItem(delegate
            {
                LinkState link;
                HomeStatus state = ReadHome(current, out link);
                OnUi(delegate
                {
                    homeProbeBusy = false;
                    if (!Object.ReferenceEquals(current, panel)) return;
                    if (state == null)
                    {
                        if (lifecycleTest) { QuitMonitor(); return; }
                        if (++homeFailures < 2) return;
                        status.Text = "Монитор временно не отвечает";
                        modelTitle.Text = "Нет свежих данных"; modelHint.Text = "Проверю связь автоматически.";
                        phoneState.Text = "Телефон: статус пока неизвестен"; return;
                    }
                    homeFailures = 0;
                    status.Text = state.Fresh ? "Монитор на связи" : "Монитор запущен · жду замер";
                    if (modelTitle.Text != state.Title) modelTitle.Text = state.Title;
                    if (modelHint.Text != state.Hint) modelHint.Text = state.Hint;
                    string text = state.Phone == true ? "Телефон: панель открыта" : state.Phone == false ? "Телефон: панель пока не открыта" : "Телефон: статус неизвестен";
                    if (phoneState.Text != text) phoneState.Text = text;
                    if (lifecycleTest)
                    {
                        timeout.Stop();
                        Process saved = child;
                        SetQrOpen(true);
                        bool qrReady = qrPanel.Visible && copy.Visible && qr.Image != null;
                        SetQrOpen(false);
                        bool folded = !qrPanel.Visible && open.Enabled && pair.Enabled;
                        Close();
                        LifecycleVerified = qrReady && folded && state.Phone.HasValue && !Visible && saved != null && child == saved && !saved.HasExited;
                        QuitMonitor();
                    }
                });
            });
        }

        private static long Dimension(byte[] a, int i)
        {
            return ((long)a[i] << 24) | ((long)a[i+1] << 16) | ((long)a[i+2] << 8) | a[i+3];
        }

        private static bool Local(IPAddress ip)
        {
            byte[] b = ip.GetAddressBytes();
            return b.Length == 4 && (b[0] == 10 || (b[0] == 192 && b[1] == 168) || (b[0] == 172 && b[1] >= 16 && b[1] <= 31));
        }

        internal static bool TryPanel(string value, out Uri u, int expectedPort = 8767)
        {
            IPAddress address;
            return Uri.TryCreate(value, UriKind.Absolute, out u) && u.Scheme == "http" && u.Port == expectedPort &&
                u.UserInfo.Length == 0 && u.AbsolutePath == "/" && u.Query.Length == 0 &&
                IPAddress.TryParse(u.Host, out address) && Local(address) &&
                Regex.IsMatch(u.Fragment, @"\A#[a-zA-Z0-9_-]{32}\z");
        }

        private void SelectNetwork()
        {
            var menu = new ContextMenuStrip();
            var automatic = menu.Items.Add("Выбрать автоматически");
            automatic.Click += delegate { host = null; StartBackend(); };
            int count = 0;
            try
            {
                foreach (NetworkInterface adapter in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (adapter.OperationalStatus != OperationalStatus.Up || adapter.NetworkInterfaceType == NetworkInterfaceType.Loopback)
                        continue;
                    foreach (UnicastIPAddressInformation entry in adapter.GetIPProperties().UnicastAddresses)
                    {
                        if (entry.Address.AddressFamily != AddressFamily.InterNetwork || !Local(entry.Address)) continue;
                        string ip = entry.Address.ToString();
                        if (count++ == 0) menu.Items.Add(new ToolStripSeparator());
                        var item = menu.Items.Add(adapter.Name.Replace("&", "&&") + " · " + ip);
                        item.Click += delegate { host = ip; StartBackend(); };
                    }
                }
            }
            catch (NetworkInformationException) {}
            if (count == 0) menu.Items.Add("Нет активных домашних сетей").Enabled = false;
            menu.Closed += delegate { menu.Dispose(); };
            menu.Show(network, new Point(0, network.Height));
        }

        private void StopBackend()
        {
            timeout.Stop();
            Process current = child;
            child = null;
            if (current == null) return;
            try
            {
                if (!current.HasExited)
                {
                    try { current.StandardInput.Close(); } catch (IOException) {}
                    if (!current.WaitForExit(1400))
                    {
                        current.Kill();
                        current.WaitForExit(400);
                    }
                }
            }
            catch (InvalidOperationException) {}
            catch (System.ComponentModel.Win32Exception) {}
            finally { current.Dispose(); }
        }

        private void CheckUpdates()
        {
            if (closing || !trayUpdate.Enabled) return;
            trayUpdate.Enabled = false;
            trayUpdate.Text = "Проверяем GitHub…";
            System.Threading.ThreadPool.QueueUserWorkItem(delegate {
                WindowsRelease installed = null, latest = null;
                bool failedCheck = false;
                try
                {
                    installed = ReleaseUpdates.ReadInstalled(AppDomain.CurrentDomain.BaseDirectory);
                    latest = ReleaseUpdates.FetchLatest();
                }
                catch (Exception) { failedCheck = true; }
                OnUi(delegate {
                    try
                    {
                        ShowPairing();
                        if (failedCheck)
                        {
                            MessageBox.Show(this, installed == null
                                ? "Не удалось определить установленную версию. Распакуй Windows-архив целиком и попробуй снова."
                                : "Не удалось проверить обновления на GitHub. Проверь интернет и попробуй ещё раз.",
                                "Обновления AI Pulse", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        }
                        else if (latest == null || latest.CompareTo(installed) <= 0)
                        {
                            MessageBox.Show(this, latest == null
                                ? "На GitHub нет готовой сборки Windows x64."
                                : "У тебя уже актуальная версия для Windows: " + installed.VersionText + ".",
                                "Обновления AI Pulse", MessageBoxButtons.OK, MessageBoxIcon.Information);
                        }
                        else if (MessageBox.Show(this,
                            "Для Windows доступна версия " + latest.VersionText + ".\nСейчас установлена " + installed.VersionText
                                + ".\n\nОткрыть страницу релиза на GitHub?",
                            "Обновления AI Pulse", MessageBoxButtons.YesNo, MessageBoxIcon.Information,
                            MessageBoxDefaultButton.Button2) == DialogResult.Yes)
                        {
                            try { Process.Start(new ProcessStartInfo(latest.Page.AbsoluteUri) { UseShellExecute = true }); }
                            catch (Exception)
                            {
                                MessageBox.Show(this, "Не удалось открыть браузер.", "Обновления AI Pulse",
                                    MessageBoxButtons.OK, MessageBoxIcon.Warning);
                            }
                        }
                    }
                    finally
                    {
                        trayUpdate.Text = "Проверить обновления";
                        trayUpdate.Enabled = true;
                    }
                });
            });
        }

        private void OpenPanel()
        {
            Uri activePanel = panel;
            if (activePanel == null) return;
            try { Process.Start(new ProcessStartInfo(activePanel.AbsoluteUri) { UseShellExecute = true }); }
            catch { ShowPairing(); detail.Text = "Не удалось открыть браузер. Скопируй ссылку из раздела QR."; }
        }

        internal void RequestShow() { OnUi(ShowPairing); }

        private void ShowPairing()
        {
            if (closing) return;
            Show();
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
        }

        private void QuitMonitor()
        {
            quitRequested = true;
            Close();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            if (e.Cancel) return;
            if (!quitRequested && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                if (!lifecycleTest) tray.Visible = true;
                Hide();
                if (!lifecycleTest && !trayNoticeShown)
                {
                    trayNoticeShown = true;
                    tray.ShowBalloonTip(3500, "AI Pulse работает", "Чтобы показать QR или выключить монитор, нажми значок AI Pulse рядом с часами.", ToolTipIcon.Info);
                }
                return;
            }
            closing = true;
            StopBackend();
            ClearPairing();
            timeout.Dispose();
            homeTimer.Dispose();
            tray.Visible = false;
            tray.Dispose();
            trayMenu.Dispose();
            if (trayIcon != null) trayIcon.Dispose();
        }
    }
}
