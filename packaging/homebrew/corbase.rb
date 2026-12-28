cask "corbase" do
  version "2.1.2"
  sha256 "6c77e3b70c197610fc6a14c7369c1cc1f8198bba74bb0297d3915bf280c322fb"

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
