using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace AIPulse.Windows
{
    internal sealed class WindowsRelease : IComparable<WindowsRelease>
    {
        private static readonly Regex Pattern = new Regex(
            @"\Av?(?<major>0|[1-9][0-9]{0,5})\.(?<minor>0|[1-9][0-9]{0,5})(?:\.(?<patch>0|[1-9][0-9]{0,5}))?(?:-(?<phase>beta|rc)\.(?<serial>0|[1-9][0-9]{0,5}))?\z",
            RegexOptions.CultureInvariant);
        private int major, minor, patch, phase, serial;
        internal string Tag { get; private set; }

        internal static WindowsRelease Parse(string tag)
        {
            Match m = Pattern.Match(tag ?? "");
            if (!m.Success) return null;
            Func<string, int> part = key => m.Groups[key].Success
                ? Int32.Parse(m.Groups[key].Value, CultureInfo.InvariantCulture) : 0;
            return new WindowsRelease { Tag = tag, major = part("major"), minor = part("minor"),
                patch = part("patch"), phase = m.Groups["phase"].Value == "beta" ? 0 : m.Groups["phase"].Value == "rc" ? 1 : 2, serial = part("serial") };
        }

        public int CompareTo(WindowsRelease other)
        {
            if (other == null) return 1;
            int cmp = major.CompareTo(other.major);
            if (cmp == 0) cmp = minor.CompareTo(other.minor);
            if (cmp == 0) cmp = patch.CompareTo(other.patch);
            if (cmp == 0) cmp = phase.CompareTo(other.phase);
            if (cmp == 0) cmp = serial.CompareTo(other.serial);
            return cmp;
        }

        internal string VersionText { get { return Tag.TrimStart('v'); } }
        internal string AssetName { get { return "AI-Pulse-" + VersionText + "-Windows-x64.zip"; } }
        internal Uri Page
        {
            get { return new Uri("https://github.com/" + ReleaseUpdates.Repository + "/releases/tag/" + Tag); }
        }
    }

    internal static class ReleaseUpdates
    {
        internal const string Repository = "neposredstvennok73-prog/ai-pulse";
        private const int MaxPages = 4;
        private const int PageSize = 30;
        private const int MaxBytes = 1600000;
        private const int TimeLimitMs = 12000;

        public sealed class AppMetadata { public string version { get; set; } }
        public sealed class Asset
        {
            public string name { get; set; }
            public string state { get; set; }
            public long size { get; set; }
        }
        public sealed class Release
        {
            public string tag_name { get; set; }
            public bool? draft { get; set; }
            public Asset[] assets { get; set; }
        }

        internal static WindowsRelease ReadInstalled(string root)
        {
            var file = new FileInfo(Path.Combine(root, "package.json"));
            if (!file.Exists || file.Length > 16000) throw new InvalidDataException();
            var metadata = new JavaScriptSerializer().Deserialize<AppMetadata>(File.ReadAllText(file.FullName, Encoding.UTF8));
            var version = WindowsRelease.Parse(metadata == null ? null : metadata.version);
            if (version == null) throw new InvalidDataException();
            return version;
        }

        internal static WindowsRelease Pick(IEnumerable<Release> releases, WindowsRelease best)
        {
            if (releases == null) throw new InvalidDataException();
            foreach (var release in releases)
            {
                if (release == null || release.draft != false || release.assets == null) continue;
                var version = WindowsRelease.Parse(release.tag_name);
                if (version == null || version.CompareTo(best) <= 0) continue;
                foreach (var asset in release.assets)
                    if (asset != null && asset.size > 0 && asset.state == "uploaded" && asset.name == version.AssetName)
                    { best = version; break; }
            }
            return best;
        }

        internal static WindowsRelease FetchLatest()
        {
            // This .NET Framework launcher must not use its legacy TLS defaults.
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            Stopwatch clock = Stopwatch.StartNew();
            WindowsRelease best = null;
            for (int page = 1; page <= MaxPages; page++)
            {
                int timeLeft = TimeLimitMs - (int)clock.ElapsedMilliseconds;
                if (timeLeft <= 0) throw new TimeoutException();
                string query = "https://api.github.com/repos/" + Repository + "/releases?per_page=" + PageSize + "&page=" + page;
                var request = (HttpWebRequest)WebRequest.Create(query);
                request.UserAgent = "AI-Pulse-Windows-UpdateCheck";
                request.Accept = "application/vnd.github+json";
                request.AllowAutoRedirect = false;
                request.Timeout = Math.Min(5500, timeLeft);
                request.ReadWriteTimeout = Math.Min(2800, timeLeft);
                request.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    if (response.StatusCode != HttpStatusCode.OK || response.ContentLength > MaxBytes)
                        throw new InvalidDataException();
                    using (var source = response.GetResponseStream())
                    using (var output = new MemoryStream())
                    {
                        if (source == null) throw new InvalidDataException();
                        var buffer = new byte[8192];
                        for (;;)
                        {
                            if (clock.ElapsedMilliseconds > TimeLimitMs) throw new TimeoutException();
                            int count = source.Read(buffer, 0, buffer.Length);
                            if (count == 0) break;
                            if (output.Length + count > MaxBytes) throw new InvalidDataException();
                            output.Write(buffer, 0, count);
                        }
                        var parser = new JavaScriptSerializer { MaxJsonLength = MaxBytes, RecursionLimit = 16 };
                        best = Pick(parser.Deserialize<Release[]>(Encoding.UTF8.GetString(output.ToArray())), best);
                    }
                    if ((response.Headers["Link"] ?? "").IndexOf("rel=\"next\"", StringComparison.Ordinal) < 0)
                        return best; // Never follow a URL supplied in a header.
                }
            }
            throw new InvalidDataException(); // Incomplete history is not "up to date".
        }

        internal static bool SelfTest()
        {
            var v9 = WindowsRelease.Parse("3.0.0-beta.9");
            var v10 = WindowsRelease.Parse("v3.0-beta.10");
            var rc1 = WindowsRelease.Parse("v3.0-rc.1");
            var rc2 = WindowsRelease.Parse("v3.0-rc.2");
            var stable = WindowsRelease.Parse("v3.0");
            if (v9 == null || v10 == null || stable == null || v10.CompareTo(v9) <= 0
                || rc1 == null || rc2 == null || rc1.CompareTo(v10) <= 0 || rc2.CompareTo(rc1) <= 0
                || stable.CompareTo(rc2) <= 0 || v9.CompareTo(WindowsRelease.Parse("v3.0-beta.9")) != 0
                || WindowsRelease.Parse("v3.0-beta.10\n") != null || WindowsRelease.Parse("v3.0-beta.10/evil") != null
                || WindowsRelease.Parse("v3.0-beta.10?redirect=1") != null || WindowsRelease.Parse("v3.0-beta.010") != null)
                return false;
            var apk = new Asset { name = "AI-Pulse-3.1-beta.1.apk", size = 100, state = "uploaded" };
            var zip = new Asset { name = v10.AssetName, size = 100, state = "uploaded" };
            var uploading = new Asset { name = "AI-Pulse-4.0-Windows-x64.zip", size = 0, state = "starter" };
            var best = Pick(new [] {
                new Release { tag_name = "v3.1-beta.1", draft = false, assets = new [] { apk } },
                new Release { tag_name = "v4.0", draft = false, assets = new [] { uploading } },
                new Release { tag_name = "v3.0-beta.10", draft = false, assets = new [] { zip } },
                new Release { tag_name = "v5.0", draft = true, assets = new [] { new Asset { name = "AI-Pulse-5.0-Windows-x64.zip", size = 100, state = "uploaded" } } },
                new Release { tag_name = "v3.0-beta.9", draft = false, assets = null },
            }, null);
            return best != null && best.CompareTo(v10) == 0
                && rc1.AssetName == "AI-Pulse-3.0-rc.1-Windows-x64.zip"
                && best.Page.AbsoluteUri == "https://github.com/" + Repository + "/releases/tag/v3.0-beta.10";
        }
    }
}
