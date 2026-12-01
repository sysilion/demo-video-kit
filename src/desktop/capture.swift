// dvk-capture: record one macOS window with ScreenCaptureKit (macOS 12.3+).
//
//   dvk-capture --check                        "granted" / "denied" (Screen Recording permission), exit 0 / 1
//   dvk-capture --window <id> --out <file.mp4> [--fps 30] [--no-cursor]
//
// Prints "started <unix time>" when the first frame is written, records until SIGINT/SIGTERM
// (or stdin closes), then finalizes the file and prints "stopped <frames>".
// Compiled on first use: swiftc -O capture.swift -o dvk-capture
import AppKit
import AVFoundation
import CoreGraphics
import Foundation
import ScreenCaptureKit

func fail(_ msg: String, _ code: Int32 = 2) -> Never {
  FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
  exit(code)
}

final class Recorder: NSObject, SCStreamOutput, SCStreamDelegate {
  private var writer: AVAssetWriter?
  private var input: AVAssetWriterInput?
  private var stream: SCStream?
  private var started = false
  private var frames = 0
  private let out: URL
  private let queue = DispatchQueue(label: "dvk.capture")

  init(out: URL) { self.out = out }

  func start(windowID: CGWindowID, fps: Int, cursor: Bool) async throws {
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard let win = content.windows.first(where: { $0.windowID == windowID }) else {
      fail("window \(windowID) not found (is it on screen?)", 3)
    }
    let scale = NSScreen.screens.first(where: { $0.frame.intersects(win.frame) })?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    let cfg = SCStreamConfiguration()
    cfg.width = max(2, Int(win.frame.width * scale) & ~1)
    cfg.height = max(2, Int(win.frame.height * scale) & ~1)
    cfg.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(fps))
    cfg.showsCursor = cursor
    cfg.pixelFormat = kCVPixelFormatType_32BGRA
    cfg.queueDepth = 6

    try? FileManager.default.removeItem(at: out)
    let w = try AVAssetWriter(outputURL: out, fileType: .mp4)
    let i = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: cfg.width, AVVideoHeightKey: cfg.height,
      AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 12_000_000],
    ])
    i.expectsMediaDataInRealTime = true
    w.add(i)
    writer = w
    input = i

    let s = SCStream(filter: SCContentFilter(desktopIndependentWindow: win), configuration: cfg, delegate: self)
    try s.addStreamOutput(self, type: .screen, sampleHandlerQueue: queue)
    try await s.startCapture()
    stream = s
  }

  func stream(_ stream: SCStream, didOutputSampleBuffer sb: CMSampleBuffer, of type: SCStreamOutputType) {
    guard type == .screen, sb.isValid, let writer = writer, let input = input else { return }
    // idle/blank frames carry no pixels
    guard let info = CMSampleBufferGetSampleAttachmentsArray(sb, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
          let raw = info.first?[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete else { return }
    if !started {
      guard writer.startWriting() else { fail("cannot write \(out.path): \(writer.error?.localizedDescription ?? "unknown error")") }
      writer.startSession(atSourceTime: sb.presentationTimeStamp)
      started = true
      print("started \(Date().timeIntervalSince1970)")
      fflush(stdout)
    }
    if input.isReadyForMoreMediaData, input.append(sb) { frames += 1 }
  }

  func stream(_ stream: SCStream, didStopWithError error: Error) {
    fail("capture stopped: \(error.localizedDescription)", 4)
  }

  func stop() async {
    try? await stream?.stopCapture()
    let n: Int = queue.sync { frames }
    if started, let writer = writer, let input = input {
      input.markAsFinished()
      await writer.finishWriting()
    }
    print("stopped \(n)")
    fflush(stdout)
  }
}

var args = Array(CommandLine.arguments.dropFirst())
func opt(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

if args.contains("--check") {
  let ok = CGPreflightScreenCaptureAccess()
  print(ok ? "granted" : "denied")
  exit(ok ? 0 : 1)
}
guard let idText = opt("--window"), let id = UInt32(idText), let outPath = opt("--out") else {
  fail("usage: dvk-capture --check | --window <id> --out <file.mp4> [--fps 30] [--no-cursor]")
}
if !CGPreflightScreenCaptureAccess() {
  fail("Screen Recording permission is not granted to this terminal (System Settings → Privacy & Security → Screen Recording)", 5)
}
let fps = Int(opt("--fps") ?? "30") ?? 30
let recorder = Recorder(out: URL(fileURLWithPath: outPath))

signal(SIGINT, SIG_IGN)
signal(SIGTERM, SIG_IGN)
var sources: [DispatchSourceSignal] = []
for sig in [SIGINT, SIGTERM] {
  let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
  src.setEventHandler { Task { await recorder.stop(); exit(0) } }
  src.resume()
  sources.append(src)
}
Task {
  do { try await recorder.start(windowID: id, fps: fps, cursor: !args.contains("--no-cursor")) }
  catch { fail("capture failed: \(error.localizedDescription)", 4) }
}
dispatchMain()
