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
curl https://raw.githubusercontent.com/nvm-sh/nvm/v0.34.0/install.sh | bash
. ~/.bashrc
# Install nvm
nvm install 18
nvm use 18
echo node -v
#gitlab pat glpat-***REMOVED***
cd ~
echo "why" > qw1323.txt
git clone https://maximoplus.com/ADv7aSqVvJMjyw8Y7UwL8EXDSbY2MF345yU6abmGe6UaHnppYf/docbookmark-infra.git
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -s -c file:/home/ec2-user/docbookmark-infra/lib/cloudwatch-agent-config.json
cd docbookmark-infra/backgroundProcessing
echo "S3_BUCKET=${s3Bucket}" >> .env
echo "THUMBNAIL_QUEUE_URL=${thumbnailQueueUrl}" >> .env
echo "PAGE_ARCHIVAL_QUEUE_URL=${pageArchivalQueueUrl}" >> .env
npm install
npm run build
nohup node dist/app.js >output.log 2>&1 &
echo "Done"
EOF
chown ec2-user:ec2-user /tmp/installScript2.sh && chmod a+x /tmp/installScript2.sh
sleep 1; su - ec2-user -c "/tmp/installScript2.sh" > /home/ec2-user/install.log
# su - ec2-user -c 'cd ~ && git clone https://maximoplus.com/ADv7aSqVvJMjyw8Y7UwL8EXDSbY2MF345yU6abmGe6UaHnppYf/docbookmark-infra.git && cd docbookmark-infra/backgroundProcessing && npm install && npm build && nohup node ./dist/app.js &'




