yum update -y
yum install -y gcc-c++ make
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.34.0/install.sh | bash
. ~/.nvm/nvm.sh
nvm install 16
yum install -y git
yum install -y emacs
amazon-linux-extras install epel -y
yum install -y chromium
git clone https://maximoplus.com/ADv7aSqVvJMjyw8Y7UwL8EXDSbY2MF345yU6abmGe6UaHnppYf/docbookmark-infra.git
cd docbookmark-infra/backgroundProcessing
npm install
npm build



