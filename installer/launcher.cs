// installer/launcher.cs — compiled into prometheus.exe (Windows).
// Starts the app with NO console window, logs everything to prometheus.log,
// keeps token.txt next to this exe in sync with the bridge token, and puts the
// whole process tree in a Windows Job Object so nothing survives if this exe is
// killed in Task Manager.
// Debug: run  prometheus.exe --console  to get a visible console instead.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

static class PrometheusLauncher
{
    // ---- Job Object: kill the whole tree when the last job handle closes ----
    const int JobObjectExtendedLimitInformation = 9;
    const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS
    {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public IntPtr MinimumWorkingSetSize;
        public IntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public IntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public IntPtr ProcessMemoryLimit;
        public IntPtr JobMemoryLimit;
        public IntPtr PeakProcessMemoryUsed;
        public IntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, IntPtr lpInfo, uint cbInfoLength);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr hObject);

    static IntPtr job = IntPtr.Zero;
    static int jobError = 0;

    static IntPtr CreateKillOnCloseJob()
    {
        // Default security => the handle is NOT inheritable, so children cannot
        // keep the job alive after this process is gone.
        IntPtr h = CreateJobObject(IntPtr.Zero, null);
        if (h == IntPtr.Zero) { jobError = Marshal.GetLastWin32Error(); return IntPtr.Zero; }

        JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        int len = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
        IntPtr buf = Marshal.AllocHGlobal(len);
        try
        {
            Marshal.StructureToPtr(info, buf, false);
            if (!SetInformationJobObject(h, JobObjectExtendedLimitInformation, buf, (uint)len))
            {
                jobError = Marshal.GetLastWin32Error();
                CloseHandle(h);
                return IntPtr.Zero;
            }
        }
        finally { Marshal.FreeHGlobal(buf); }
        return h;
    }

    static int Fail(string msg)
    {
        MessageBox.Show(msg, "Prometheus", MessageBoxButtons.OK, MessageBoxIcon.Error);
        return 1;
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool showConsole = false;
        foreach (string a in args)
            if (string.Equals(a, "--console", StringComparison.OrdinalIgnoreCase)) showConsole = true;

        string exeDir = AppDomain.CurrentDomain.BaseDirectory;

        // Two supported layouts: installed (<exe>\prometheus\) and a plain clone (<exe>\).
        string appDir = null;
        string[] tries = { Path.Combine(exeDir, "prometheus"), exeDir };
        foreach (string dir in tries)
            if (File.Exists(Path.Combine(dir, "scripts", "launch-chrome.js"))) { appDir = dir; break; }

        if (appDir == null)
            return Fail("Could not find scripts\\launch-chrome.js.\n\nLooked in:\n" +
                        Path.Combine(exeDir, "prometheus") + "\n" + exeDir);

        string logPath = Path.Combine(exeDir, "prometheus.log");
        StreamWriter log = null;
        if (!showConsole)
        {
            try
            {
                FileMode mode = FileMode.Append;
                try { if (File.Exists(logPath) && new FileInfo(logPath).Length > 2000000) mode = FileMode.Create; }
                catch { }
                FileStream fs = new FileStream(logPath, mode, FileAccess.Write, FileShare.Read);
                log = new StreamWriter(fs);
                log.AutoFlush = true;
                log.WriteLine("");
                log.WriteLine("=== Prometheus start " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " ===");
            }
            catch { log = null; }
        }

        job = CreateKillOnCloseJob();
        if (log != null)
        {
            if (job == IntPtr.Zero)
                log.WriteLine("[launcher] WARNING: process job not created (win32 " + jobError +
                              "). Children may survive a forced kill.");
            else
                log.WriteLine("[launcher] process job created (kill-on-close).");
        }

        ProcessStartInfo si = new ProcessStartInfo("node", "scripts\\launch-chrome.js");
        si.WorkingDirectory = appDir;
        si.UseShellExecute = false;
        if (showConsole)
        {
            si.CreateNoWindow = false;
        }
        else
        {
            si.CreateNoWindow = true;
            si.RedirectStandardOutput = true;
            si.RedirectStandardError = true;
        }

        Process p;
        try { p = Process.Start(si); }
        catch (Exception e)
        {
            if (log != null) { log.WriteLine("START FAILED: " + e.Message); log.Dispose(); }
            if (job != IntPtr.Zero) CloseHandle(job);
            return Fail("Could not start Node.js.\n\nInstall the LTS version from https://nodejs.org, then try again.\n\n" + e.Message);
        }

        if (job != IntPtr.Zero)
        {
            if (AssignProcessToJobObject(job, p.Handle))
            {
                if (log != null) log.WriteLine("[launcher] app assigned to the job: ending prometheus.exe ends the whole tree.");
            }
            else if (log != null)
            {
                log.WriteLine("[launcher] WARNING: could not assign the app to the job (win32 " +
                              Marshal.GetLastWin32Error() + "). Children may survive a forced kill.");
            }
        }

        if (log != null)
        {
            p.OutputDataReceived += (s, e) => { if (e.Data != null) log.WriteLine(e.Data); };
            p.ErrorDataReceived += (s, e) => { if (e.Data != null) log.WriteLine("[err] " + e.Data); };
            p.BeginOutputReadLine();
            p.BeginErrorReadLine();
        }

        // The bridge creates the token on first start. Copy it next to this exe.
        string cfgBase = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".config");
        string tokenFile = Path.Combine(cfgBase, "prometheus", "bridge-token");
        if (!File.Exists(tokenFile)) tokenFile = Path.Combine(cfgBase, "qwen-cockpit", "bridge-token");
        string outToken = Path.Combine(exeDir, "token.txt");
        DateTime deadline = DateTime.UtcNow.AddSeconds(90);
        while (!p.HasExited && DateTime.UtcNow < deadline)
        {
            try
            {
                if (File.Exists(tokenFile))
                {
                    string t = File.ReadAllText(tokenFile).Trim();
                    if (t.Length > 0)
                    {
                        if (!File.Exists(outToken) || File.ReadAllText(outToken).Trim() != t)
                            File.WriteAllText(outToken, t + Environment.NewLine);
                        break;
                    }
                }
            }
            catch { }
            Thread.Sleep(500);
        }

        p.WaitForExit();
        int code = 0;
        try { code = p.ExitCode; } catch { }

        if (log != null) log.WriteLine("=== Prometheus exit code " + code + " ===");
        if (job != IntPtr.Zero) { CloseHandle(job); job = IntPtr.Zero; }   // kills anything still alive
        if (log != null) log.Dispose();

        if (!showConsole && code != 0)
            return Fail("Prometheus stopped with an error (exit code " + code + ").\n\nDetails are in:\n" + logPath);

        return code;
    }
}