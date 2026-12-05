class QwenSetup < Formula
  desc "Configure the public Qwen Code CLI for the AMCG in-house model"
  homepage "https://github.com/choyunsung/homebrew-quetta"
  url "https://github.com/choyunsung/homebrew-quetta/archive/refs/tags/v0.1.0.tar.gz"
  sha256 "85853b7c9b562fddd8bd3445f4575d0e7d2c25dbed1a50328ff9b08b0cc74d8e"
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
