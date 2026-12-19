import Darwin

// Prints "<pid> <phys_footprint bytes>" for every process this user may inspect.
func usage(_ pid: pid_t) -> rusage_info_v0? {
  var info = rusage_info_v0()
  let rc = withUnsafeMutablePointer(to: &info) { pointer in
    pointer.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
      proc_pid_rusage(pid, RUSAGE_INFO_V0, $0)
    }
  }
  return rc == 0 ? info : nil
}

let census = CommandLine.arguments.contains("--census")
var timebase = mach_timebase_info_data_t()
if census {
  guard mach_timebase_info(&timebase) == KERN_SUCCESS, timebase.denom > 0 else { exit(1) }
}
let capacity = Int(proc_listallpids(nil, 0)) + 64
var pids = [pid_t](repeating: 0, count: max(capacity, 64))
let count = Int(proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.stride)))
var output = ""
for pid in pids.prefix(max(count, 0)) where pid > 0 {
  if let info = usage(pid) {
    if census {
      var bsd = proc_bsdinfo()
      let size = Int32(MemoryLayout<proc_bsdinfo>.size)
      guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &bsd, size) == size,
            usage(pid)?.ri_proc_start_abstime == info.ri_proc_start_abstime else { continue }
      let cpuNs = (info.ri_user_time + info.ri_system_time) * UInt64(timebase.numer) / UInt64(timebase.denom)
      output += "\(pid) \(bsd.pbi_ppid) \(info.ri_proc_start_abstime) \(info.ri_phys_footprint) \(info.ri_resident_size) \(cpuNs)\n"
    } else {
      output += "\(pid) \(info.ri_phys_footprint)\n"
    }
  }
}
print(output, terminator: "")
