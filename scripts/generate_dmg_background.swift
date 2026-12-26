import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let repoRoot = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let outDir = repoRoot.appendingPathComponent("packaging/macos", isDirectory: true)
try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)

let logicalW: CGFloat = 600
let logicalH: CGFloat = 380

// Finder icon coordinates use top-left origin:
//   Corbase.app  (160, 168) -> icon 104pt occupies y=116..220, label ~y=227..246
//   Applications (440, 168) -> icon 104pt occupies y=116..220, label ~y=227..246
// Pedestals span Finder y=92..270 (164 x 178 pt, r=28) so both icon AND label sit
// comfortably inside with generous 24pt top/bottom clearance.
let cardW: CGFloat = 164
let cardH: CGFloat = 178
let cardRadius: CGFloat = 28
let cardCenterYFinder: CGFloat = 181
let cardCenterY: CGFloat = logicalH - cardCenterYFinder // CoreGraphics bottom-left origin

let appCenter = CGPoint(x: 160, y: cardCenterY)
let appsCenter = CGPoint(x: 440, y: cardCenterY)
let arrowCenter = CGPoint(x: logicalW / 2, y: logicalH - 172)

func makeRoundedRectPath(_ rect: CGRect, radius: CGFloat) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
}

func renderBackground(scale: CGFloat, filename: String) throws {
    let w = Int(logicalW * scale)
    let h = Int(logicalH * scale)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: nil,
        width: w,
        height: h,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
        fatalError("Failed to create CGContext for \(filename)")
    }

    ctx.scaleBy(x: scale, y: scale)
    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)

    // 1. Cool anodized titanium-silver base gradient (legible in both Finder Light & Dark).
    let baseColors = [
        CGColor(srgbRed: 0.863, green: 0.890, blue: 0.933, alpha: 1.0), // #dce3ee (top)
        CGColor(srgbRed: 0.792, green: 0.827, blue: 0.886, alpha: 1.0), // #cad3e2 (bottom)
    ] as CFArray
    if let baseGrad = CGGradient(colorsSpace: colorSpace, colors: baseColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(
            baseGrad,
            start: CGPoint(x: 0, y: logicalH),
            end: CGPoint(x: 0, y: 0),
            options: []
        )
    }

    // 2. Soft studio skylight radial highlight from top-center.
    let skylightColors = [
        CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.55),
        CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.0),
    ] as CFArray
    if let skylight = CGGradient(colorsSpace: colorSpace, colors: skylightColors, locations: [0.0, 1.0]) {
        ctx.drawRadialGradient(
            skylight,
            startCenter: CGPoint(x: logicalW / 2, y: logicalH),
            startRadius: 0,
            endCenter: CGPoint(x: logicalW / 2, y: logicalH),
            endRadius: 360,
            options: []
        )
    }

    // 3. Precision micro-dot matrix fading smoothly toward window edges.
    let spacing: CGFloat = 20
    let maxDist: CGFloat = 290
    let center = CGPoint(x: logicalW / 2, y: logicalH / 2)
    var y: CGFloat = 20
    while y <= logicalH - 20 {
        var x: CGFloat = 20
        while x <= logicalW - 20 {
            let dx = x - center.x
            let dy = (y - center.y) * 1.35
            let dist = sqrt(dx * dx + dy * dy)
            let fade = max(0, 1.0 - dist / maxDist)
            if fade > 0.02 {
                let alpha = 0.055 * fade * fade
                ctx.setFillColor(CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: alpha))
                ctx.fillEllipse(in: CGRect(x: x - 1.0, y: y - 1.0, width: 2.0, height: 2.0))
            }
            x += spacing
        }
        y += spacing
    }

    // 4. Subtle inset architectural frame with top specular highlight.
    let frameRect = CGRect(x: 12, y: 12, width: logicalW - 24, height: logicalH - 24)
    let framePath = makeRoundedRectPath(frameRect, radius: 16)
    ctx.saveGState()
    ctx.addPath(framePath)
    ctx.setStrokeColor(CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.06))
    ctx.setLineWidth(1.0)
    ctx.strokePath()
    ctx.restoreGState()

    let innerFrameRect = CGRect(x: 13, y: 13, width: logicalW - 26, height: logicalH - 26)
    let innerFramePath = makeRoundedRectPath(innerFrameRect, radius: 15)
    ctx.saveGState()
    ctx.addPath(innerFramePath)
    ctx.setStrokeColor(CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.35))
    ctx.setLineWidth(0.75)
    ctx.strokePath()
    ctx.restoreGState()

    // 5. Left frosted-glass pedestal behind Corbase.app (icon + label fit cleanly inside).
    let appCard = CGRect(
        x: appCenter.x - cardW / 2,
        y: appCenter.y - cardH / 2,
        width: cardW,
        height: cardH
    )
    let appCardPath = makeRoundedRectPath(appCard, radius: cardRadius)

    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -8),
        blur: 22,
        color: CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.08)
    )
    ctx.addPath(appCardPath)
    ctx.setFillColor(CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.36))
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(appCardPath)
    ctx.clip()
    let cardGradColors = [
        CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.44),
        CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.28),
    ] as CFArray
    if let cardGrad = CGGradient(colorsSpace: colorSpace, colors: cardGradColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(
            cardGrad,
            start: CGPoint(x: appCard.midX, y: appCard.maxY),
            end: CGPoint(x: appCard.midX, y: appCard.minY),
            options: []
        )
    }
    ctx.restoreGState()

    // Outer hairline + inset top/edge specular rim on left card.
    ctx.saveGState()
    ctx.addPath(appCardPath)
    ctx.setStrokeColor(CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.08))
    ctx.setLineWidth(1.0)
    ctx.strokePath()
    let appInsetPath = makeRoundedRectPath(appCard.insetBy(dx: 1.0, dy: 1.0), radius: cardRadius - 1.0)
    ctx.addPath(appInsetPath)
    ctx.setStrokeColor(CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.65))
    ctx.setLineWidth(1.0)
    ctx.strokePath()
    ctx.restoreGState()

    // 6. Right recessed anodized drop-well behind Applications (engraved dashed outline).
    let appsCard = CGRect(
        x: appsCenter.x - cardW / 2,
        y: appsCenter.y - cardH / 2,
        width: cardW,
        height: cardH
    )
    let appsCardPath = makeRoundedRectPath(appsCard, radius: cardRadius)

    ctx.saveGState()
    ctx.addPath(appsCardPath)
    ctx.setFillColor(CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.035))
    ctx.fillPath()
    ctx.restoreGState()

    // Faint white companion offset stroke for subtle engraved depth.
    ctx.saveGState()
    let engravedPath = makeRoundedRectPath(appsCard.offsetBy(dx: 0, dy: -1.0), radius: cardRadius)
    ctx.addPath(engravedPath)
    ctx.setStrokeColor(CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.45))
    ctx.setLineWidth(1.25)
    ctx.setLineCap(.round)
    ctx.setLineDash(phase: 0, lengths: [7, 6])
    ctx.strokePath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(appsCardPath)
    ctx.setStrokeColor(CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.20))
    ctx.setLineWidth(1.25)
    ctx.setLineCap(.round)
    ctx.setLineDash(phase: 0, lengths: [7, 6])
    ctx.strokePath()
    ctx.restoreGState()

    // 7. Ambient warm glow & progressive guide dots flanking center arrow medallion.
    let haloColors = [
        CGColor(srgbRed: 1.0, green: 0.624, blue: 0.039, alpha: 0.14), // #ff9f0a
        CGColor(srgbRed: 1.0, green: 0.624, blue: 0.039, alpha: 0.0),
    ] as CFArray
    if let halo = CGGradient(colorsSpace: colorSpace, colors: haloColors, locations: [0.0, 1.0]) {
        ctx.drawRadialGradient(
            halo,
            startCenter: arrowCenter,
            startRadius: 6,
            endCenter: arrowCenter,
            endRadius: 46,
            options: []
        )
    }

    let dots: [(x: CGFloat, r: CGFloat, color: CGColor)] = [
        (256, 1.75, CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.18)),
        (266, 2.1,  CGColor(srgbRed: 0.878, green: 0.463, blue: 0.0,   alpha: 0.36)),
        (334, 2.1,  CGColor(srgbRed: 0.941, green: 0.533, blue: 0.0,   alpha: 0.52)),
        (344, 1.75, CGColor(srgbRed: 1.0,   green: 0.624, blue: 0.039, alpha: 0.28)),
    ]
    for d in dots {
        ctx.setFillColor(d.color)
        ctx.fillEllipse(in: CGRect(x: d.x - d.r, y: arrowCenter.y - d.r, width: d.r * 2, height: d.r * 2))
    }

    // 8. Center sculpted frosted-glass medallion (46pt diameter).
    let medRadius: CGFloat = 23
    let medRect = CGRect(
        x: arrowCenter.x - medRadius,
        y: arrowCenter.y - medRadius,
        width: medRadius * 2,
        height: medRadius * 2
    )
    let medPath = CGPath(ellipseIn: medRect, transform: nil)

    ctx.saveGState()
    ctx.setShadow(
        offset: CGSize(width: 0, height: -5),
        blur: 16,
        color: CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.13)
    )
    ctx.addPath(medPath)
    ctx.setFillColor(CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.92))
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(medPath)
    ctx.clip()
    let medGradColors = [
        CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.94),
        CGColor(srgbRed: 0.933, green: 0.949, blue: 0.969, alpha: 0.88), // #eef2f7
    ] as CFArray
    if let medGrad = CGGradient(colorsSpace: colorSpace, colors: medGradColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(
            medGrad,
            start: CGPoint(x: arrowCenter.x, y: medRect.maxY),
            end: CGPoint(x: arrowCenter.x, y: medRect.minY),
            options: []
        )
    }
    ctx.restoreGState()

    // Crisp outer rim + top specular arc on medallion.
    ctx.saveGState()
    ctx.addPath(medPath)
    ctx.setStrokeColor(CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.09))
    ctx.setLineWidth(1.0)
    ctx.strokePath()

    let specArc = CGMutablePath()
    specArc.addArc(
        center: arrowCenter,
        radius: medRadius - 1.0,
        startAngle: 0.25 * .pi,
        endAngle: 0.75 * .pi,
        clockwise: false
    )
    ctx.addPath(specArc)
    ctx.setStrokeColor(CGColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.90))
    ctx.setLineWidth(1.0)
    ctx.setLineCap(.round)
    ctx.strokePath()
    ctx.restoreGState()

    // SF-Symbol-proportioned arrow clipped to smooth Corbase orange gradient (#ff9f0a -> #e07600).
    let arrowPath = CGMutablePath()
    arrowPath.move(to: CGPoint(x: arrowCenter.x - 8.5, y: arrowCenter.y))
    arrowPath.addLine(to: CGPoint(x: arrowCenter.x + 8.0, y: arrowCenter.y))
    arrowPath.move(to: CGPoint(x: arrowCenter.x + 1.5, y: arrowCenter.y + 6.5))
    arrowPath.addLine(to: CGPoint(x: arrowCenter.x + 8.0, y: arrowCenter.y))
    arrowPath.addLine(to: CGPoint(x: arrowCenter.x + 1.5, y: arrowCenter.y - 6.5))

    let strokedArrow = arrowPath.copy(
        strokingWithWidth: 2.6,
        lineCap: .round,
        lineJoin: .round,
        miterLimit: 4
    )
    ctx.saveGState()
    ctx.addPath(strokedArrow)
    ctx.clip()
    let arrowGradColors = [
        CGColor(srgbRed: 1.0, green: 0.624, blue: 0.039, alpha: 1.0),   // #ff9f0a
        CGColor(srgbRed: 0.878, green: 0.463, blue: 0.0, alpha: 1.0),   // #e07600
    ] as CFArray
    if let arrowGrad = CGGradient(colorsSpace: colorSpace, colors: arrowGradColors, locations: [0.0, 1.0]) {
        ctx.drawLinearGradient(
            arrowGrad,
            start: CGPoint(x: arrowCenter.x - 10, y: arrowCenter.y + 8),
            end: CGPoint(x: arrowCenter.x + 10, y: arrowCenter.y - 8),
            options: []
        )
    }
    ctx.restoreGState()

    // 9. Whisper-quiet signature Corbase pulse line accent (Finder y=322 -> cgY=58).
    let pulseY = logicalH - 322
    let pulsePath = CGMutablePath()
    pulsePath.move(to: CGPoint(x: 96, y: pulseY))
    pulsePath.addLine(to: CGPoint(x: 274, y: pulseY))
    pulsePath.addLine(to: CGPoint(x: 284, y: pulseY + 3.0))
    pulsePath.addLine(to: CGPoint(x: 291, y: pulseY - 4.5))
    pulsePath.addLine(to: CGPoint(x: 300, y: pulseY + 11.0))
    pulsePath.addLine(to: CGPoint(x: 308, y: pulseY - 7.5))
    pulsePath.addLine(to: CGPoint(x: 315, y: pulseY + 2.5))
    pulsePath.addLine(to: CGPoint(x: 323, y: pulseY))
    pulsePath.addLine(to: CGPoint(x: 504, y: pulseY))

    let strokedPulse = pulsePath.copy(
        strokingWithWidth: 1.4,
        lineCap: .round,
        lineJoin: .round,
        miterLimit: 4
    )
    ctx.saveGState()
    ctx.addPath(strokedPulse)
    ctx.clip()
    let pulseGradColors = [
        CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.0),
        CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.14),
        CGColor(srgbRed: 0.941, green: 0.533, blue: 0.0,   alpha: 0.50),
        CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.14),
        CGColor(srgbRed: 0.059, green: 0.090, blue: 0.165, alpha: 0.0),
    ] as CFArray
    let pulseLocations: [CGFloat] = [0.0, 0.34, 0.50, 0.66, 1.0]
    if let pulseGrad = CGGradient(colorsSpace: colorSpace, colors: pulseGradColors, locations: pulseLocations) {
        ctx.drawLinearGradient(
            pulseGrad,
            start: CGPoint(x: 96, y: pulseY),
            end: CGPoint(x: 504, y: pulseY),
            options: []
        )
    }
    ctx.restoreGState()

    guard let image = ctx.makeImage() else {
        fatalError("Failed to create CGImage for \(filename)")
    }

    let url = outDir.appendingPathComponent(filename)
    guard let dest = CGImageDestinationCreateWithURL(
        url as CFURL,
        UTType.png.identifier as CFString,
        1,
        nil
    ) else {
        fatalError("Failed to create image destination for \(filename)")
    }
    CGImageDestinationAddImage(dest, image, nil)
    if !CGImageDestinationFinalize(dest) {
        fatalError("Failed to write \(filename)")
    }
    print("Wrote \(url.path) (\(w)x\(h))")
}

try renderBackground(scale: 1.0, filename: "dmg-background.png")
try renderBackground(scale: 2.0, filename: "dmg-background@2x.png")
