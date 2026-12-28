cask "corbase" do
  version "2.1.1"
  sha256 "7c78e1fa2d0b6631ecc93ed014a61a2fa11a98932ece03bcbdbd71125f9f81c6"

  url "https://github.com/apogex/corbase/releases/download/v#{version}/Corbase_#{version}.dmg"
  name "Corbase"
  desc "Local-first Apple Health recovery, sleep, and endurance analytics"
  homepage "https://corbase.app/"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: :monterey
  depends_on arch: :arm64

  app "Corbase.app"

  zap trash: [
    "~/Library/Application Support/Corbase",
    "~/Library/Caches/com.apogex.corbase",
    "~/Library/Preferences/com.apogex.corbase.plist",
    "~/Library/Saved Application State/com.apogex.corbase.savedState",
    "~/Library/WebKit/com.apogex.corbase",
  ]
end
