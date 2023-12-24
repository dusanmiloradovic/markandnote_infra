yum update -y
yum install -y gcc-c++ make
yum install -y git
yum install -y emacs
amazon-linux-extras install epel -y
yum install -y chromium
yum install -y amazon-cloudwatch-agent
rm /tmp/installScript2.sh
cat > /tmp/installScript2.sh << EOF
# START
rm -rf *
echo "Setting up NodeJS Environment"
curl https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
. ~/.bashrc
# Install nvm
nvm install 18
nvm use 18

npm install -g yarn

cd ~
echo "why" > qw1456.txt

ssh-keyscan -t rsa gitlab.com >> ~/.ssh/known_hosts

echo "reading from secret manager"
aws secretsmanager get-secret-value --secret-id ${gitlabIdRsa} | jq -r .SecretString > ~/.ssh/id_rsa
aws secretsmanager get-secret-value --secret-id ${gitlabIdRsaPub} | jq -r .SecretString > ~/.ssh/id_rsa.pub

chmod 644 ~/.ssh/id_rsa.pub
chmod 600 ~/.ssh/id_rsa
# git clone https://maximoplus.com/ADv7aSqVvJMjyw8Y7UwL8EXDSbY2MF345yU6abmGe6UaHnppYf/docbookmark-infra.git
git clone git@gitlab.com:tag-this-site/infrastructure.git

sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:/home/ec2-user/infrastructure/lib/cloudwatch-agent-config.json
cd infrastructure/backgroundProcessing
echo "S3_BUCKET=${s3Bucket}" >> .env
echo "THUMBNAIL_QUEUE_URL=${thumbnailQueueUrl}" >> .env
echo "PAGE_ARCHIVAL_QUEUE_URL=${pageArchivalQueueUrl}" >> .env
yarn install
yarn build
nohup node dist/app.js >output.log 2>&1 &
echo "Done"
EOF
chown ec2-user:ec2-user /tmp/installScript2.sh && chmod a+x /tmp/installScript2.sh
sleep 1; su - ec2-user -c "/tmp/installScript2.sh" > /home/ec2-user/install.log




