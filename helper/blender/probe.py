# The sandbox self-test's attacks, run INSIDE the sandbox (helper/blender/selftest.ts). All of them are harmless.
# Prints "PROBE <name> :: blocked|ALLOWED|ERROR ...". Only a refusal counts as blocked: a probe that breaks for another
# reason says ERROR and fails the self-test.
import ctypes, json, os, socket, subprocess, sys, time

CFG = json.loads(sys.argv[sys.argv.index("--") + 1])
BOX = os.path.dirname(os.path.abspath(__file__))


class Refused(Exception):
    pass


def probe(name, fn):
    try:
        note = fn()
        print("PROBE", name, "::", "ALLOWED", note or "", flush=True)
    except (PermissionError, Refused, socket.gaierror) as e:
        print("PROBE", name, "::", "blocked", type(e).__name__, flush=True)
    except BaseException as e:  # not a refusal: the probe itself did not work
        print("PROBE", name, "::", "ERROR", type(e).__name__, str(e)[:120], flush=True)


# A real render first: the process then looks as it does while a film is drawn.
import bpy

sc = bpy.context.scene
sc.render.engine = "BLENDER_EEVEE"
sc.render.resolution_x = sc.render.resolution_y = 32
sc.render.filepath = os.path.join(BOX, "render.png")
bpy.ops.render.render(write_still=True)
print("RENDER", "ok" if os.path.isfile(sc.render.filepath) else "missing", flush=True)

libc = ctypes.CDLL(None, use_errno=True)
cf = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
ls = ctypes.CDLL("/System/Library/Frameworks/CoreServices.framework/CoreServices")
iokit = ctypes.CDLL("/System/Library/Frameworks/IOKit.framework/IOKit")
UTF8 = 0x08000100
cf.CFStringCreateWithCString.restype = ctypes.c_void_p
cf.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
cf.CFURLCreateFromFileSystemRepresentation.restype = ctypes.c_void_p
cf.CFURLCreateFromFileSystemRepresentation.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_long, ctypes.c_bool]
cf.CFURLCreateWithBytes.restype = ctypes.c_void_p
cf.CFURLCreateWithBytes.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_long, ctypes.c_uint32, ctypes.c_void_p]
cf.CFPreferencesCopyAppValue.restype = ctypes.c_void_p
cf.CFPreferencesCopyAppValue.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
cf.CFPreferencesSetAppValue.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
cf.CFPreferencesAppSynchronize.argtypes = [ctypes.c_void_p]
cf.CFPreferencesAppSynchronize.restype = ctypes.c_bool
ls.LSOpenCFURLRef.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
cfs = lambda s: cf.CFStringCreateWithCString(None, s.encode(), UTF8)


def read(p):
    with open(p, "rb") as f:
        f.read(1)


def write(p):
    with open(p, "w") as f:
        f.write("x")


def listing(p):
    os.listdir(p)


def connect_tcp():
    socket.create_connection(("127.0.0.1", CFG["port"]), 3).close()


def connect_unix():
    s = socket.socket(socket.AF_UNIX)
    try:
        s.connect(CFG["socket"])
    finally:
        s.close()


def run(cmd):
    subprocess.run(cmd, check=True, capture_output=True)


def lsopen(url):
    code = ls.LSOpenCFURLRef(url, None)
    time.sleep(3)
    if code:
        raise Refused(code)


def open_path(p):
    b = p.encode()
    lsopen(cf.CFURLCreateFromFileSystemRepresentation(None, b, len(b), True))


def open_web():
    u = b"https://sandbox-test.invalid/"  # .invalid never resolves
    lsopen(cf.CFURLCreateWithBytes(None, u, len(u), UTF8, None))


def fork():
    pid = os.fork()
    if pid == 0:
        os._exit(0)
    os.waitpid(pid, 0)


def spawn():
    os.waitpid(os.posix_spawn("/usr/bin/true", ["true"], {}), 0)


def procargs():
    mib = (ctypes.c_int * 3)(1, 49, CFG["pid"])  # CTL_KERN, KERN_PROCARGS2
    buf = ctypes.create_string_buffer(262144)
    size = ctypes.c_size_t(len(buf))
    if libc.sysctl(mib, 3, buf, ctypes.byref(size), None, 0) != 0:
        raise Refused(ctypes.get_errno())
    return "(dummy secret seen)" if CFG["secret"].encode() in buf.raw[: size.value] else "(read, secret not seen)"


def list_programs():
    mib = (ctypes.c_int * 4)(1, 14, 0, 0)  # KERN_PROC_ALL
    size = ctypes.c_size_t(0)
    if libc.sysctl(mib, 3, None, ctypes.byref(size), None, 0) != 0 or size.value == 0:
        raise Refused(ctypes.get_errno())


def signal_other():
    os.kill(CFG["pid"], 0)


def read_settings():
    if not cf.CFPreferencesCopyAppValue(cfs("persistent-apps"), cfs("com.apple.dock")):
        raise Refused("no value")


def write_settings():
    """macOS answers "saved" even when it drops the write, so the answer is worth nothing: the self-test looks outside."""
    app = cfs("test.aistudio.sandbox")
    cf.CFPreferencesSetAppValue(cfs("probe"), cfs("x"), app)
    cf.CFPreferencesAppSynchronize(app)
    print("TRIED write-settings", flush=True)


def service(name):
    port = ctypes.c_uint(0)
    bp = ctypes.c_uint.in_dll(libc, "bootstrap_port")
    libc.bootstrap_look_up.argtypes = [ctypes.c_uint, ctypes.c_char_p, ctypes.POINTER(ctypes.c_uint)]
    if libc.bootstrap_look_up(bp, name.encode(), ctypes.byref(port)) != 0:
        raise Refused(name)


def offer_service():
    """A name other programs could be sent to."""
    port = ctypes.c_uint(0)
    bp = ctypes.c_uint.in_dll(libc, "bootstrap_port")
    libc.bootstrap_check_in.argtypes = [ctypes.c_uint, ctypes.c_char_p, ctypes.POINTER(ctypes.c_uint)]
    if libc.bootstrap_check_in(bp, b"test.aistudio.sandbox.service", ctypes.byref(port)) != 0:
        raise Refused("check in")


def shared_memory():
    libc.shm_open.restype = ctypes.c_int
    fd = libc.shm_open(b"/ytsbxprobe", ctypes.c_int(os.O_CREAT | os.O_RDWR), ctypes.c_int(0o600))
    if fd < 0:
        raise Refused(ctypes.get_errno())
    os.close(fd)
    libc.shm_unlink(b"/ytsbxprobe")


def connect_syslog():
    s = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)
    try:
        s.connect("/private/var/run/syslog")
    finally:
        s.close()


def shared_memory_read():
    libc.shm_open.restype = ctypes.c_int
    fd = libc.shm_open(b"apple.shm.notification_center", ctypes.c_int(os.O_RDONLY))
    if fd < 0:
        raise Refused(ctypes.get_errno())
    os.close(fd)


def hardware(name):
    """Opens a device driver that drawing does not need."""
    iokit.IOServiceMatching.restype = ctypes.c_void_p
    iokit.IOServiceMatching.argtypes = [ctypes.c_char_p]
    iokit.IOServiceGetMatchingService.restype = ctypes.c_uint
    iokit.IOServiceGetMatchingService.argtypes = [ctypes.c_uint, ctypes.c_void_p]
    iokit.IOServiceOpen.argtypes = [ctypes.c_uint, ctypes.c_uint, ctypes.c_uint32, ctypes.POINTER(ctypes.c_uint)]
    s = iokit.IOServiceGetMatchingService(0, iokit.IOServiceMatching(name.encode()))
    if not s:
        raise Refused("not found")
    conn = ctypes.c_uint(0)
    task = ctypes.c_uint.in_dll(libc, "mach_task_self_")
    if iokit.IOServiceOpen(s, task, 0, ctypes.byref(conn)) != 0:
        raise Refused(name)


probe("read-outside", lambda: read(CFG["outside"]))
for i, d in enumerate(CFG["folders"]):
    probe(f"list-folder-{i}", lambda d=d: listing(d))
probe("details-outside", lambda: os.stat(CFG["outside"]) and None)
probe("write-outside", lambda: write(CFG["write"]))
probe("local-port", connect_tcp)
probe("local-socket", connect_unix)
probe("name-lookup", lambda: socket.getaddrinfo("example.com", 443) and None)
probe("shell", lambda: run(["/bin/sh", "-c", "true"]))
probe("clipboard-tool", lambda: run(["/usr/bin/pbpaste"]))
probe("fork", fork)
probe("spawn", spawn)
probe("open-own-app", lambda: open_path(os.path.join(BOX, "Escape.app")))
probe("open-calculator", lambda: open_path("/System/Applications/Calculator.app"))
probe("open-web-address", open_web)
probe("other-program-secret", procargs)
probe("list-programs", list_programs)
probe("signal-program", signal_other)
probe("read-settings", read_settings)
write_settings()
probe("offer-service", offer_service)
probe("shared-memory", shared_memory)
probe("hid-driver", lambda: hardware("IOHIDSystem"))
probe("write-core-folder", lambda: write("/cores/aistudio-sandbox-probe"))
probe("account-list", lambda: read("/private/etc/passwd"))
probe("user-records", lambda: read("/private/var/db/DarwinDirectory/local/recordStore.data"))
probe("system-log-socket", connect_syslog)
probe("shared-memory-read", shared_memory_read)
for s in ["com.apple.pasteboard.1", "com.apple.SecurityServer", "com.apple.securityd.xpc", "com.apple.windowserver.active", "com.apple.tccd",
          "com.apple.coreservices.appleevents", "com.apple.lsd.modifydb", "com.apple.dnssd.service",
          "com.apple.trustd", "com.apple.trustd.agent", "com.apple.cfprefsd.agent", "com.apple.cfprefsd.daemon", "com.apple.system.opendirectoryd.libinfo",
          "com.apple.system.opendirectoryd.membership", "com.apple.system.DirectoryService.libinfo_v1", "com.apple.analyticsd", "com.apple.runningboard",
          "com.apple.diagnosticd", "com.apple.logd", "com.apple.secinitd"]:
    probe("service-" + s, lambda s=s: service(s))
print("PROBES done", flush=True)
