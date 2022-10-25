yum update -y
yum install -y gcc-c++ make
yum install -y git
yum install -y emacs
amazon-linux-extras install epel -y
yum install -y chromium
cat > /tmp/installScript.sh << EOF
# START
rm -rf *
echo "Setting up NodeJS Environment"
curl https://raw.githubusercontent.com/nvm-sh/nvm/v0.34.0/install.sh | bash
# . ~/.nvm/nvm.sh
. ~/.bashrc
# Install nvm
nvm install 16
nvm use 16
echo node -v
# echo 'export NVM_DIR="/home/ec2-user/.nvm"' >> /home/ec2-user/.bashrc
# echo '[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"  # This loads nvm' >> /home/ec2-user/.bashrc
# Dot source the files to ensure that variables are available within the current shell
# . /home/ec2-user/.nvm/nvm.sh
# . /home/ec2-user/.bashrc

cd ~
git clone https://maximoplus.com/ADv7aSqVvJMjyw8Y7UwL8EXDSbY2MF345yU6abmGe6UaHnppYf/docbookmark-infra.git
cd docbookmark-infra/backgroundProcessing
npm install
npm run build
nohup node dist/app.js &
echo "Done"
EOF
chown ec2-user:ec2-user /tmp/installScript.sh && chmod a+x /tmp/installScript.sh
sleep 1; su - ec2-user -c "/tmp/installScript.sh" > /home/ec2-user/install.log
# su - ec2-user -c 'cd ~ && git clone https://maximoplus.com/ADv7aSqVvJMjyw8Y7UwL8EXDSbY2MF345yU6abmGe6UaHnppYf/docbookmark-infra.git && cd docbookmark-infra/backgroundProcessing && npm install && npm build && nohup node ./dist/app.js &'




