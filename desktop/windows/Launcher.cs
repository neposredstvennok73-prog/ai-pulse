using System;
using System.Diagnostics;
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
                    && !MainWindow.TryPanel("http://127.0.0.1:8767/#" + new string('a', 32), out u) ? 0 : 1;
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
        private readonly Color muted = Color.FromArgb(170, 180, 196);
        private readonly Color accent = Color.FromArgb(170, 235, 204);
        private readonly Label status, detail, qrPlaceholder, hint;
        private readonly PictureBox qr;
        private readonly Panel qrPanel;
        private readonly Button open, copy, retry, network;
        private readonly Timer timeout;
        private readonly NotifyIcon tray;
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
            BackColor = Color.FromArgb(16, 20, 28);
            ForeColor = ink;
            ClientSize = new Size(412, 559);
            AutoScaleMode = AutoScaleMode.Dpi;
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            if (lifecycleTest) { Opacity = 0; ShowInTaskbar = false; }
            trayMenu = new ContextMenuStrip();
            trayMenu.Items.Add("Показать QR-код", null, delegate { ShowPairing(); });
            trayMenu.Items.Add("Выключить монитор", null, delegate { QuitMonitor(); });
            tray = new NotifyIcon { Icon = SystemIcons.Application, Text = "AI Pulse", ContextMenuStrip = trayMenu, Visible = false };
            tray.DoubleClick += delegate { ShowPairing(); };

            Label tag = MakeLabel("ЛОКАЛЬНЫЙ МОНИТОР", 24, 20, 364, 20, 9f, muted);
            tag.Font = new Font("Segoe UI", 9f, FontStyle.Bold);
            Label title = MakeLabel("AI Pulse", 24, 43, 364, 47, 30f, ink);
            title.Font = new Font("Segoe UI Semibold", 30f);
            status = MakeLabel("● Запуск", 24, 103, 364, 25, 13f, accent);
            detail = MakeLabel("Подключаюсь к домашней сети…", 24, 134, 364, 48, 10f, muted);
            qrPanel = new Panel { Location = new Point(98, 185), Size = new Size(216, 216), BackColor = Color.FromArgb(29, 35, 47) };
            Controls.Add(qrPanel);
            qr = new PictureBox { Dock = DockStyle.Fill, SizeMode = PictureBoxSizeMode.Zoom, Visible = false };
            qrPlaceholder = new Label { Dock = DockStyle.Fill, ForeColor = muted, Text = "Здесь будет QR-код", TextAlign = ContentAlignment.MiddleCenter };
            qrPanel.Controls.Add(qrPlaceholder);
            qrPanel.Controls.Add(qr);
            hint = MakeLabel("Камера телефона → панель в браузере.\nОдна домашняя сеть. Закрыть окно → в трей.", 24, 414, 364, 44, 9f, muted);
            hint.TextAlign = ContentAlignment.MiddleCenter;
            open = MakeButton("Открыть панель", 24, 467, 364, 38, true);
            copy = MakeButton("Копировать ссылку", 24, 516, 162, 29, false);
            retry = MakeButton("Повторить", 24, 516, 162, 29, false);
            network = MakeButton("Другая сеть ▾", 230, 516, 158, 29, false);
            AcceptButton = open;
            open.Click += delegate { if (panel != null) try { Process.Start(new ProcessStartInfo(panel.AbsoluteUri) { UseShellExecute = true }); } catch { detail.Text = "Не удалось открыть браузер. Скопируй ссылку и открой её вручную."; } };
            copy.Click += delegate { if (panel != null) try { Clipboard.SetText(panel.AbsoluteUri); detail.Text = "Ссылка скопирована. Вставь её в приложение AI Pulse на телефоне."; } catch { detail.Text = "Не удалось скопировать ссылку. Попробуй ещё раз."; } };
            retry.Click += delegate { StartBackend(); };
            network.Click += delegate { SelectNetwork(); };
            timeout = new Timer { Interval = 12000 };
            timeout.Tick += delegate { timeout.Stop(); StopBackend(); SetFailure("Запуск занял слишком много времени. Проверь подключение к сети и нажми «Повторить»."); };
            Shown += delegate { StartBackend(); };
            SetStarting();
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
                BackColor = primary ? accent : Color.FromArgb(29, 35, 47), ForeColor = primary ? Color.FromArgb(14, 32, 27) : ink,
                Cursor = Cursors.Hand, UseMnemonic = false, UseVisualStyleBackColor = false };
            b.FlatAppearance.BorderSize = primary ? 0 : 1;
            b.FlatAppearance.BorderColor = Color.FromArgb(67, 79, 100);
            Controls.Add(b);
            return b;
        }

        private void ClearPairing()
        {
            panel = null;
            qr.Visible = false;
            Image old = qr.Image;
            qr.Image = null;
            if (old != null) old.Dispose();
            qrPlaceholder.Visible = true;
            qrPanel.BackColor = Color.FromArgb(29, 35, 47);
            open.Enabled = false;
            copy.Visible = false;
        }

        private void SetStarting()
        {
            ClearPairing();
            failed = false;
            status.ForeColor = accent;
            status.Text = "● Запуск";
            detail.Text = "Подключаюсь к домашней сети…";
            retry.Visible = false;
        }

        private void SetFailure(string text)
        {
            timeout.Stop();
            ClearPairing();
            failed = true;
            status.ForeColor = Color.FromArgb(251, 182, 146);
            status.Text = "● Нет связи";
            detail.Text = text;
            retry.Visible = true;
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
            if (reply.kind != "ready" || !TryPanel(reply.panelUrl, out dest) || String.IsNullOrEmpty(reply.qrPngBase64))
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
            open.Enabled = true;
            copy.Visible = true;
            status.ForeColor = accent;
            status.Text = "● На связи";
            string name = Regex.Replace(reply.networkName ?? "", @"[\p{C}]", "").Trim();
            if (name.Length > 48) name = name.Substring(0, 48);
            detail.Text = name.Length == 0 ? "Домашняя сеть подключена." : "Сеть: " + name + " · " + dest.Host + ":" + dest.Port;
            if (lifecycleTest) BeginInvoke(new Action(delegate {
                Process saved = child;
                Close();
                LifecycleVerified = !Visible && panel != null && saved != null && child == saved && !saved.HasExited;
                QuitMonitor();
            }));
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

        internal static bool TryPanel(string value, out Uri u)
        {
            IPAddress address;
            return Uri.TryCreate(value, UriKind.Absolute, out u) && u.Scheme == "http" && u.Port == 8767 &&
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
            tray.Visible = false;
            tray.Dispose();
            trayMenu.Dispose();
        }
    }
}
