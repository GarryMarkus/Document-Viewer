use std::ffi::OsStr;
use std::io::Result;
use std::process::{Child, Command, Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(target_os = "windows")]
use std::os::windows::io::AsRawHandle;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[cfg(target_os = "windows")]
mod win_job {
    use std::ffi::c_void;

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: u32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x00002000;

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectBasicLimitInformation {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct JobObjectExtendedLimitInformation {
        basic_limit_information: JobObjectBasicLimitInformation,
        io_info: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(lp_job_attributes: *const c_void, lp_name: *const u16) -> isize;
        fn SetInformationJobObject(
            h_job: isize,
            job_object_information_class: u32,
            lp_job_object_information: *const c_void,
            cb_job_object_information_length: u32,
        ) -> i32;
        fn AssignProcessToJobObject(h_job: isize, h_process: isize) -> i32;
        fn CloseHandle(h_object: isize) -> i32;
    }

    /// RAII guard for a Windows Job Object configured with KILL_ON_JOB_CLOSE
    /// so child and COM descendant processes are terminated if cancelled or dropped.
    pub struct JobGuard(isize);

    impl JobGuard {
        pub fn attach(process_handle: isize) -> Option<Self> {
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if job == 0 {
                    return None;
                }
                let mut info = JobObjectExtendedLimitInformation::default();
                info.basic_limit_information.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

                let set_ok = SetInformationJobObject(
                    job,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    &info as *const _ as *const c_void,
                    std::mem::size_of::<JobObjectExtendedLimitInformation>() as u32,
                );
                if set_ok == 0 {
                    CloseHandle(job);
                    return None;
                }
                if AssignProcessToJobObject(job, process_handle) == 0 {
                    CloseHandle(job);
                    return None;
                }
                Some(Self(job))
            }
        }
    }

    impl Drop for JobGuard {
        fn drop(&mut self) {
            if self.0 != 0 {
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }
}

/// Spawns every external process with Windows CREATE_NO_WINDOW (0x08000000),
/// nulls stdin, and captures stdout/stderr instead of inheriting them.
pub fn spawn_process<P, I, S>(program: P, args: I) -> Result<Child>
where
    P: AsRef<OsStr>,
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args(args);

    cmd.spawn()
}

/// Runs an external process to completion using `spawn_process` and captures output.
pub fn run_process<P, I, S>(program: P, args: I) -> Result<Output>
where
    P: AsRef<OsStr>,
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    spawn_process(program, args)?.wait_with_output()
}

/// Runs a process with periodic cancellation checks, killing the process if cancelled.
pub fn run_cancellable_process<P, I, S>(
    program: P,
    args: I,
    cancelled: &AtomicBool,
) -> Result<Output>
where
    P: AsRef<OsStr>,
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    if cancelled.load(Ordering::SeqCst) {
        return Err(std::io::Error::new(
            std::io::ErrorKind::Interrupted,
            "Process cancelled before execution",
        ));
    }

    let mut child = spawn_process(program, args)?;
    #[cfg(target_os = "windows")]
    let _job_guard = win_job::JobGuard::attach(child.as_raw_handle() as isize);

    loop {
        if cancelled.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(std::io::Error::new(
                std::io::ErrorKind::Interrupted,
                "Process cancelled and killed",
            ));
        }

        match child.try_wait()? {
            Some(_status) => {
                return child.wait_with_output();
            }
            None => {
                std::thread::sleep(std::time::Duration::from_millis(40));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_hidden_process_execution() {
        #[cfg(target_os = "windows")]
        let out = run_process("powershell", ["-NoProfile", "-Command", "Write-Output 'NO_WINDOW_TEST'"]).expect("process should run");
        #[cfg(not(target_os = "windows"))]
        let out = run_process("echo", ["NO_WINDOW_TEST"]).expect("process should run");

        assert!(out.status.success());
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(stdout.contains("NO_WINDOW_TEST"));
    }

    #[test]
    fn test_cancellable_process() {
        let cancelled = std::sync::Arc::new(AtomicBool::new(false));
        let c_clone = cancelled.clone();

        // Spawn a thread that cancels after 100ms
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(100));
            c_clone.store(true, Ordering::SeqCst);
        });

        // Run a powershell command that would normally sleep 2 seconds
        #[cfg(target_os = "windows")]
        let res = run_cancellable_process("powershell", ["-NoProfile", "-Command", "Start-Sleep -Seconds 2"], &cancelled);
        #[cfg(not(target_os = "windows"))]
        let res = run_cancellable_process("sleep", ["2"], &cancelled);

        assert!(res.is_err(), "Cancellable process must be interrupted");
    }
}
