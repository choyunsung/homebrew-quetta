class QwenSetup < Formula
  desc "Configure the public Qwen Code CLI for the AMCG in-house model"
  homepage "https://github.com/choyunsung/homebrew-quetta"
  url "https://github.com/choyunsung/homebrew-quetta/archive/refs/tags/v0.1.2.tar.gz"
  sha256 "8a67365e40222fb67717fc7b39f76c9ad3df07052f39d4abb677bf0d9ec1ea94"
  license "MIT"

  depends_on "node"
  depends_on "uv"

  def install
    libexec.install "libexec/qwen-setup.mjs"
    (bin/"qwen-setup").write <<~SH
      #!/bin/sh
      exec "#{Formula["node"].opt_bin}/node" "#{libexec}/qwen-setup.mjs" "$@"
    SH
  end

  def caveats
    <<~EOS
      Run once (and again any time) to apply the settings to ~/.qwen:
        qwen-setup
      Show differences only:
        qwen-setup --check
    EOS
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/qwen-setup --version")
  end
end
